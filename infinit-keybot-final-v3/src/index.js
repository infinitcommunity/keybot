require('dotenv').config();

const axios = require('axios');
const {
  Client,
  GatewayIntentBits,
  Partials,
  Events,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ActionRowBuilder,
  EmbedBuilder,
  AttachmentBuilder,
  SlashCommandBuilder,
  ButtonBuilder,
  ButtonStyle
} = require('discord.js');

const { parseIds, safeInteger, isAdmin, isAllowedChannel, formatDuration } = require('./lib/utils');
const { loadProducts, getProductById, updateProduct } = require('./lib/products');
const { appendKeys, consumeKeys, countKeys, removeKeys } = require('./lib/stock');
const { saveClaim, countRecentClaimQuantity, oldestRecentClaim } = require('./lib/claims');
const { saveAction } = require('./lib/actions');
const {
  adminHubEmbed,
  adminHubRows,
  productSelect,
  planSelect,
  productPanelEmbed,
  productPanelRows,
  stockEmbed,
  planOverviewEmbed,
  infoEmbed,
  confirmRow
} = require('./lib/ui');

const CLAIM_LIMIT_PER_WINDOW = safeInteger(process.env.CLAIM_LIMIT_PER_WINDOW, 10);
const CLAIM_WINDOW_MINUTES = safeInteger(process.env.CLAIM_WINDOW_MINUTES, 60);
const CLAIM_WINDOW_MS = CLAIM_WINDOW_MINUTES * 60 * 1000;
const UPLOAD_TIMEOUT_MINUTES = safeInteger(process.env.UPLOAD_TIMEOUT_MINUTES, 10);

const pendingUploads = new Map();

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.MessageContent
  ],
  partials: [Partials.Channel]
});

function getPlan(product, planKey) {
  return product?.plans.find(item => item.key === planKey) || null;
}

function hasProductRole(member, product) {
  if (!member || !product) return false;
  if (isAdmin({ user: member.user, member })) return true;
  if (!product.requiredRoleId) return false;
  return Boolean(member.roles?.cache?.has(product.requiredRoleId));
}

function makeTxtAttachment({ userId, product, plan, keys }) {
  const content = [
    `user_id=${userId}`,
    `product_id=${product.id}`,
    `product_name=${product.name}`,
    `plan=${plan.label}`,
    `quantity=${keys.length}`,
    '',
    ...keys
  ].join('\n');

  return new AttachmentBuilder(Buffer.from(content, 'utf8'), {
    name: `${product.id}-${plan.key}-${userId}.txt`
  });
}

async function sendChannelLog(channelId, embed, files = []) {
  if (!channelId) return;
  const channel = await client.channels.fetch(channelId).catch(() => null);
  if (!channel) return;
  await channel.send({ embeds: [embed], files }).catch(() => null);
}

async function sendOwnerDm(embed, files = []) {
  const ownerId = process.env.OWNER_USER_ID;
  if (!ownerId) return;
  const owner = await client.users.fetch(ownerId).catch(() => null);
  if (!owner) return;
  await owner.send({ embeds: [embed], files }).catch(() => null);
}

async function recordAction({
  type,
  title,
  color = 0x3b82f6,
  user,
  guild,
  channelId,
  product,
  plan,
  quantity,
  lines = [],
  details = {},
  files = [],
  keyLog = false,
  status = 'success'
}) {
  const payload = {
    type,
    status,
    userId: user?.id || null,
    userTag: user?.tag || null,
    guildId: guild?.id || null,
    channelId: channelId || null,
    productId: product?.id || null,
    planKey: plan?.key || null,
    quantity: quantity || null,
    details,
    createdAt: new Date().toISOString()
  };

  saveAction(payload);

  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle(title)
    .setDescription(lines.filter(Boolean).join('\n'))
    .setTimestamp(new Date(payload.createdAt));

  await sendOwnerDm(embed, files);
  await sendChannelLog(keyLog ? (process.env.KEY_LOG_CHANNEL_ID || process.env.LOG_CHANNEL_ID) : process.env.LOG_CHANNEL_ID, embed, files);
}

function getRemainingUserAllowance(userId, productId, planKey) {
  const used = countRecentClaimQuantity({ userId, productId, planKey, withinMs: CLAIM_WINDOW_MS });
  return Math.max(0, CLAIM_LIMIT_PER_WINDOW - used);
}

function getCooldownRemaining(userId, productId, planKey) {
  const oldest = oldestRecentClaim({ userId, productId, planKey, withinMs: CLAIM_WINDOW_MS });
  if (!oldest) return 0;
  const resetAt = new Date(oldest.createdAt).getTime() + CLAIM_WINDOW_MS;
  return Math.max(0, resetAt - Date.now());
}

async function registerSlashCommands() {
  const command = new SlashCommandBuilder()
    .setName('setup')
    .setDescription('Central do bot')
    .addSubcommand(sub => sub.setName('paineis').setDescription('Abre o hub admin dos painéis'));

  const guildId = process.env.GUILD_ID;
  if (guildId) {
    const guild = await client.guilds.fetch(guildId).catch(() => null);
    if (guild) {
      await guild.commands.set([command]).catch(console.error);
      return;
    }
  }
  await client.application.commands.set([command]).catch(console.error);
}

async function publishProductPanel(channel, product, actor) {
  const sent = await channel.send({
    embeds: [productPanelEmbed(product)],
    components: productPanelRows(product)
  });

  updateProduct(product.id, {
    panelMessageId: sent.id,
    panelChannelId: channel.id
  });

  await recordAction({
    type: 'panel_publish',
    title: '📌 Painel de produto publicado',
    color: 0x22c55e,
    user: actor,
    guild: channel.guild,
    channelId: channel.id,
    product,
    lines: [
      `**Staff:** <@${actor.id}>`,
      `**Produto:** ${product.name}`,
      `**ID:** \`${product.id}\``,
      `**Canal:** <#${channel.id}>`,
      `**Cargo:** ${product.requiredRoleId ? `<@&${product.requiredRoleId}>` : '`não configurado`'}`
    ]
  });

  return sent;
}

async function processStockUploadMessage(message) {
  const sessionKey = `${message.guild.id}:${message.author.id}`;
  const pending = pendingUploads.get(sessionKey);
  if (!pending || pending.channelId !== message.channel.id) return false;

  if (pending.expiresAt < Date.now()) {
    pendingUploads.delete(sessionKey);
    await message.reply('A sessão de upload expirou. Abra de novo pelo `/setup paineis`.').catch(() => null);
    return true;
  }

  const product = getProductById(pending.productId);
  const plan = getPlan(product, pending.planKey);
  if (!product || !plan) {
    pendingUploads.delete(sessionKey);
    await message.reply('Produto ou plano inválido.').catch(() => null);
    return true;
  }

  let text = '';
  const attachment = message.attachments.first();

  if (attachment) {
    if (!attachment.name?.toLowerCase().endsWith('.txt')) {
      await message.reply('Envie um arquivo `.txt` com 1 key por linha.').catch(() => null);
      return true;
    }

    const response = await axios.get(attachment.url, { responseType: 'text', timeout: 15000 }).catch(() => null);
    if (!response?.data) {
      await message.reply('Não consegui baixar o arquivo `.txt`.').catch(() => null);
      return true;
    }
    text = String(response.data);
  } else if (message.content?.trim()) {
    text = message.content.trim();
  } else {
    await message.reply('Envie o `.txt` ou cole as keys na mensagem.').catch(() => null);
    return true;
  }

  const keys = text.split(/\r?\n/).map(item => item.trim()).filter(Boolean);
  const result = appendKeys(product.id, plan.key, keys);
  pendingUploads.delete(sessionKey);

  await message.reply([
    `✅ Stock atualizado em **${product.name} / ${plan.label}**`,
    `Adicionadas: **${result.added}**`,
    `Duplicadas ignoradas: **${result.duplicatesSkipped}**`,
    `Total atual: **${result.totalAfter}**`
  ].join('\n')).catch(() => null);

  await recordAction({
    type: 'stock_upload',
    title: '📦 Upload de stock concluído',
    color: 0x22c55e,
    user: message.author,
    guild: message.guild,
    channelId: message.channel.id,
    product,
    plan,
    quantity: result.added,
    lines: [
      `**Staff:** <@${message.author.id}>`,
      `**Produto:** ${product.name}`,
      `**ID:** \`${product.id}\``,
      `**Plano:** ${plan.label}`,
      `**Adicionadas:** ${result.added}`,
      `**Duplicadas ignoradas:** ${result.duplicatesSkipped}`,
      `**Canal:** <#${message.channel.id}>`
    ]
  });

  return true;
}

client.once(Events.ClientReady, async () => {
  console.log(`Bot online como ${client.user.tag}`);
  await registerSlashCommands();
});

client.on(Events.MessageCreate, async (message) => {
  if (message.author.bot || !message.guild) return;
  if (!isAdmin(message)) return;
  await processStockUploadMessage(message).catch(async error => {
    await message.reply(`Falha no upload: ${error.message}`).catch(() => null);
  });
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (interaction.isChatInputCommand()) {
    if (interaction.commandName !== 'setup' || interaction.options.getSubcommand() !== 'paineis') return;
    if (!isAdmin(interaction)) {
      return interaction.reply({ content: 'Você não tem permissão para abrir o setup.', ephemeral: true });
    }
    if (!isAllowedChannel(interaction.channelId)) {
      return interaction.reply({ content: 'Este canal não está liberado.', ephemeral: true });
    }

    return interaction.reply({
      embeds: [adminHubEmbed()],
      components: adminHubRows(),
      ephemeral: true
    });
  }

  if (interaction.isButton()) {
    if (!isAllowedChannel(interaction.channelId)) {
      return interaction.reply({ content: 'Este canal não está liberado.', ephemeral: true });
    }

    if (interaction.customId === 'admin_refresh_hub') {
      if (!isAdmin(interaction)) return interaction.reply({ content: 'Sem permissão.', ephemeral: true });
      return interaction.update({ embeds: [adminHubEmbed()], components: adminHubRows() });
    }

    if (interaction.customId === 'admin_publish_panel') {
      if (!isAdmin(interaction)) return interaction.reply({ content: 'Sem permissão.', ephemeral: true });
      return interaction.reply({
        content: 'Selecione o produto para publicar o painel no canal atual.',
        components: [productSelect('admin_publish_panel_select', 'Escolha o produto do painel')],
        ephemeral: true
      });
    }

    if (interaction.customId === 'admin_edit_product') {
      if (!isAdmin(interaction)) return interaction.reply({ content: 'Sem permissão.', ephemeral: true });
      return interaction.reply({
        content: 'Selecione o produto que você quer editar.',
        components: [productSelect('admin_edit_product_select', 'Escolha o produto para editar')],
        ephemeral: true
      });
    }

    if (interaction.customId === 'admin_set_role') {
      if (!isAdmin(interaction)) return interaction.reply({ content: 'Sem permissão.', ephemeral: true });
      return interaction.reply({
        content: 'Selecione o produto para setar o cargo de acesso.',
        components: [productSelect('admin_set_role_select', 'Escolha o produto para setar o cargo')],
        ephemeral: true
      });
    }

    if (interaction.customId === 'admin_view_stock') {
      if (!isAdmin(interaction)) return interaction.reply({ content: 'Sem permissão.', ephemeral: true });
      return interaction.reply({
        content: 'Selecione o produto para ver o stock.',
        components: [productSelect('admin_view_stock_select', 'Escolha o produto para ver o stock')],
        ephemeral: true
      });
    }

    if (interaction.customId === 'admin_add_stock') {
      if (!isAdmin(interaction)) return interaction.reply({ content: 'Sem permissão.', ephemeral: true });
      return interaction.reply({
        content: 'Selecione o produto para adicionar stock por modal.',
        components: [productSelect('admin_add_stock_select', 'Escolha o produto para adicionar stock')],
        ephemeral: true
      });
    }

    if (interaction.customId === 'admin_upload_stock') {
      if (!isAdmin(interaction)) return interaction.reply({ content: 'Sem permissão.', ephemeral: true });
      return interaction.reply({
        content: 'Selecione o produto para abrir a sessão de upload TXT.',
        components: [productSelect('admin_upload_stock_select', 'Escolha o produto do upload')],
        ephemeral: true
      });
    }

    if (interaction.customId === 'admin_remove_stock') {
      if (!isAdmin(interaction)) return interaction.reply({ content: 'Sem permissão.', ephemeral: true });
      return interaction.reply({
        content: 'Selecione o produto para remover stock.',
        components: [productSelect('admin_remove_stock_select', 'Escolha o produto para remover stock')],
        ephemeral: true
      });
    }

    if (interaction.customId.startsWith('open_generator:')) {
      const productId = interaction.customId.split(':')[1];
      const product = getProductById(productId);
      if (!product) return interaction.reply({ content: 'Produto não encontrado.', ephemeral: true });

      if (!hasProductRole(interaction.member, product)) {
        await recordAction({
          type: 'claim_open_denied',
          status: 'denied',
          title: '⛔ Usuário sem cargo do produto',
          color: 0xef4444,
          user: interaction.user,
          guild: interaction.guild,
          channelId: interaction.channelId,
          product,
          keyLog: true,
          lines: [
            `**Usuário:** <@${interaction.user.id}>`,
            `**ID:** \`${interaction.user.id}\``,
            `**Produto:** ${product.name}`,
            `**ID do produto:** \`${product.id}\``,
            `**Cargo exigido:** ${product.requiredRoleId ? `<@&${product.requiredRoleId}>` : '`não configurado`'}`
          ]
        });
        return interaction.reply({ content: 'Você não tem o cargo de acesso desse produto.', ephemeral: true });
      }

      return interaction.reply({
        content: `**${product.name}**\nID: \`${product.id}\`\nSelecione o plano para continuar.`,
        components: [planSelect(product, 'claim_plan_select', 'Escolha o plano para gerar')],
        ephemeral: true
      });
    }

    if (interaction.customId.startsWith('view_plans:')) {
      const productId = interaction.customId.split(':')[1];
      const product = getProductById(productId);
      if (!product) return interaction.reply({ content: 'Produto não encontrado.', ephemeral: true });
      return interaction.reply({ embeds: [planOverviewEmbed(product)], ephemeral: true });
    }

    if (interaction.customId.startsWith('product_info:')) {
      const productId = interaction.customId.split(':')[1];
      const product = getProductById(productId);
      if (!product) return interaction.reply({ content: 'Produto não encontrado.', ephemeral: true });
      return interaction.reply({ embeds: [infoEmbed(product)], ephemeral: true });
    }

    if (interaction.customId.startsWith('open_qty_modal:')) {
      const [, productId, planKey] = interaction.customId.split(':');
      const product = getProductById(productId);
      const plan = getPlan(product, planKey);
      if (!product || !plan) return interaction.reply({ content: 'Produto/plano inválido.', ephemeral: true });
      if (!hasProductRole(interaction.member, product)) return interaction.reply({ content: 'Você não tem o cargo desse produto.', ephemeral: true });

      const modal = new ModalBuilder()
        .setCustomId(`qty_modal:${product.id}:${plan.key}`)
        .setTitle(`Quantidade • ${product.name}`);

      const quantityInput = new TextInputBuilder()
        .setCustomId('quantity_input')
        .setLabel(`Quantidade para ${plan.label} (1-10)`)
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setPlaceholder('Digite entre 1 e 10')
        .setMinLength(1)
        .setMaxLength(2);

      modal.addComponents(new ActionRowBuilder().addComponents(quantityInput));
      return interaction.showModal(modal);
    }

    if (interaction.customId.startsWith('confirm_claim:')) {
      const [, productId, planKey, quantityRaw] = interaction.customId.split(':');
      const quantity = safeInteger(quantityRaw, 0);
      const product = getProductById(productId);
      const plan = getPlan(product, planKey);
      if (!product || !plan) return interaction.reply({ content: 'Produto/plano inválido.', ephemeral: true });
      if (!hasProductRole(interaction.member, product)) return interaction.reply({ content: 'Você não tem o cargo desse produto.', ephemeral: true });
      if (quantity < 1 || quantity > 10) return interaction.reply({ content: 'A quantidade precisa ser entre 1 e 10.', ephemeral: true });

      const remainingAllowance = getRemainingUserAllowance(interaction.user.id, product.id, plan.key);
      if (remainingAllowance < quantity) {
        const cooldownMs = getCooldownRemaining(interaction.user.id, product.id, plan.key);
        await recordAction({
          type: 'claim_limit_block',
          status: 'denied',
          title: '⏱️ Limite por produto/plano atingido',
          color: 0xf59e0b,
          user: interaction.user,
          guild: interaction.guild,
          channelId: interaction.channelId,
          product,
          plan,
          quantity,
          keyLog: true,
          lines: [
            `**Usuário:** <@${interaction.user.id}>`,
            `**ID:** \`${interaction.user.id}\``,
            `**Produto:** ${product.name}`,
            `**Plano:** ${plan.label}`,
            `**Solicitado:** ${quantity}`,
            `**Restante na janela:** ${remainingAllowance}`,
            `**Cooldown:** ${formatDuration(cooldownMs)}`
          ]
        });
        return interaction.reply({ content: `Restam **${remainingAllowance}** key(s) agora nesse produto/plano. Tenta de novo em **${formatDuration(cooldownMs)}**.`, ephemeral: true });
      }

      const availableStock = countKeys(product.id, plan.key);
      if (availableStock < quantity) {
        await recordAction({
          type: 'claim_no_stock',
          status: 'denied',
          title: '🚫 Stock insuficiente',
          color: 0xef4444,
          user: interaction.user,
          guild: interaction.guild,
          channelId: interaction.channelId,
          product,
          plan,
          quantity,
          keyLog: true,
          lines: [
            `**Usuário:** <@${interaction.user.id}>`,
            `**ID:** \`${interaction.user.id}\``,
            `**Produto:** ${product.name}`,
            `**Plano:** ${plan.label}`,
            `**Solicitado:** ${quantity}`,
            `**Disponível:** ${availableStock}`
          ]
        });
        return interaction.reply({ content: `Stock insuficiente em **${product.name} / ${plan.label}**. Disponível: **${availableStock}**.`, ephemeral: true });
      }

      const keys = consumeKeys(product.id, plan.key, quantity);
      if (!keys || keys.length !== quantity) {
        return interaction.reply({ content: 'Falha ao consumir o stock. Tente novamente.', ephemeral: true });
      }

      const claim = {
        userId: interaction.user.id,
        userTag: interaction.user.tag,
        productId: product.id,
        productName: product.name,
        planKey: plan.key,
        planLabel: plan.label,
        quantity,
        keys,
        channelId: interaction.channelId,
        guildId: interaction.guildId,
        createdAt: new Date().toISOString()
      };
      saveClaim(claim);

      const dmAttachment = makeTxtAttachment({ userId: interaction.user.id, product, plan, keys });
      const logAttachment = makeTxtAttachment({ userId: interaction.user.id, product, plan, keys });
      const ephemeralAttachment = makeTxtAttachment({ userId: interaction.user.id, product, plan, keys });
      const keysText = keys.map((key, index) => `${index + 1}. \`${key}\``).join('\n');

      let deliveredInDm = true;
      const userDmEmbed = new EmbedBuilder()
        .setColor(0x22c55e)
        .setTitle('✅ Keys liberadas')
        .setDescription([
          `**Produto:** ${product.name}`,
          `**ID:** \`${product.id}\``,
          `**Plano:** ${plan.label}`,
          `**Quantidade:** ${quantity}`,
          '',
          keysText,
          '',
          'O arquivo `.txt` está anexado para facilitar no celular.'
        ].join('\n'));

      await interaction.user.send({ embeds: [userDmEmbed], files: [dmAttachment] }).catch(() => {
        deliveredInDm = false;
      });

      await recordAction({
        type: 'claim_success',
        title: '📥 Keys geradas',
        color: 0x22c55e,
        user: interaction.user,
        guild: interaction.guild,
        channelId: interaction.channelId,
        product,
        plan,
        quantity,
        keyLog: true,
        files: [logAttachment],
        details: { keys, deliveredInDm },
        lines: [
          `**Usuário:** <@${interaction.user.id}>`,
          `**ID do usuário:** \`${interaction.user.id}\``,
          `**Produto:** ${product.name}`,
          `**ID do produto:** \`${product.id}\``,
          `**Plano:** ${plan.label}`,
          `**Quantidade:** ${quantity}`,
          `**DM do cliente:** ${deliveredInDm ? 'entregue' : 'fechada'}`,
          `**Canal:** <#${interaction.channelId}>`,
          '',
          '**Keys**',
          keys.map(key => `• \`${key}\``).join('\n')
        ]
      });

      if (deliveredInDm) {
        return interaction.reply({
          content: '✅ Keys enviadas na sua DM. Também anexei um `.txt` aqui para facilitar no celular.',
          files: [ephemeralAttachment],
          ephemeral: true
        });
      }

      return interaction.reply({
        content: ['Sua DM está fechada. Segue o `.txt` e as keys aqui no ephemeral:', '', keysText].join('\n'),
        files: [ephemeralAttachment],
        ephemeral: true
      });
    }
  }

  if (interaction.isStringSelectMenu()) {
    if (!isAllowedChannel(interaction.channelId)) {
      return interaction.reply({ content: 'Este canal não está liberado.', ephemeral: true });
    }

    if (interaction.customId === 'admin_publish_panel_select') {
      if (!isAdmin(interaction)) return interaction.reply({ content: 'Sem permissão.', ephemeral: true });
      const product = getProductById(interaction.values[0]);
      if (!product) return interaction.update({ content: 'Produto não encontrado.', components: [] });
      await publishProductPanel(interaction.channel, product, interaction.user);
      return interaction.update({ content: `Painel de **${product.name}** publicado no canal atual.`, components: [] });
    }

    if (interaction.customId === 'admin_edit_product_select') {
      if (!isAdmin(interaction)) return interaction.reply({ content: 'Sem permissão.', ephemeral: true });
      const product = getProductById(interaction.values[0]);
      if (!product) return interaction.update({ content: 'Produto não encontrado.', components: [] });

      const modal = new ModalBuilder()
        .setCustomId(`product_edit_modal:${product.id}`)
        .setTitle(`Editar produto • ${product.id}`);

      const nameInput = new TextInputBuilder()
        .setCustomId('name_input')
        .setLabel('Nome do produto')
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setValue(product.name.slice(0, 100));

      const emojiInput = new TextInputBuilder()
        .setCustomId('emoji_input')
        .setLabel('Emoji do produto')
        .setStyle(TextInputStyle.Short)
        .setRequired(false)
        .setValue((product.emoji || '').slice(0, 10));

      const descriptionInput = new TextInputBuilder()
        .setCustomId('description_input')
        .setLabel('Descrição do produto')
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(false)
        .setValue((product.description || '').slice(0, 400));

      const supportInput = new TextInputBuilder()
        .setCustomId('support_input')
        .setLabel('Texto de suporte/info')
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(false)
        .setValue((product.supportText || '').slice(0, 400));

      modal.addComponents(
        new ActionRowBuilder().addComponents(nameInput),
        new ActionRowBuilder().addComponents(emojiInput),
        new ActionRowBuilder().addComponents(descriptionInput),
        new ActionRowBuilder().addComponents(supportInput)
      );
      return interaction.showModal(modal);
    }

    if (interaction.customId === 'admin_set_role_select') {
      if (!isAdmin(interaction)) return interaction.reply({ content: 'Sem permissão.', ephemeral: true });
      const product = getProductById(interaction.values[0]);
      if (!product) return interaction.update({ content: 'Produto não encontrado.', components: [] });

      const modal = new ModalBuilder()
        .setCustomId(`product_role_modal:${product.id}`)
        .setTitle(`Cargo do produto • ${product.id}`);

      const roleInput = new TextInputBuilder()
        .setCustomId('role_input')
        .setLabel('ID do cargo que poderá gerar')
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setPlaceholder(product.requiredRoleId || 'Cole o ID do cargo');

      modal.addComponents(new ActionRowBuilder().addComponents(roleInput));
      return interaction.showModal(modal);
    }

    if (interaction.customId === 'admin_view_stock_select') {
      if (!isAdmin(interaction)) return interaction.reply({ content: 'Sem permissão.', ephemeral: true });
      const product = getProductById(interaction.values[0]);
      if (!product) return interaction.update({ content: 'Produto não encontrado.', components: [] });
      return interaction.update({ content: 'Stock carregado.', embeds: [stockEmbed(product)], components: [] });
    }

    if (interaction.customId === 'admin_add_stock_select') {
      if (!isAdmin(interaction)) return interaction.reply({ content: 'Sem permissão.', ephemeral: true });
      const product = getProductById(interaction.values[0]);
      if (!product) return interaction.update({ content: 'Produto não encontrado.', components: [] });
      return interaction.update({
        content: `Produto: **${product.name}**\nID: \`${product.id}\`\nEscolha o plano para adicionar stock por modal.`,
        components: [planSelect(product, 'admin_add_stock_plan_select', 'Escolha o plano para adicionar stock')]
      });
    }

    if (interaction.customId === 'admin_upload_stock_select') {
      if (!isAdmin(interaction)) return interaction.reply({ content: 'Sem permissão.', ephemeral: true });
      const product = getProductById(interaction.values[0]);
      if (!product) return interaction.update({ content: 'Produto não encontrado.', components: [] });
      return interaction.update({
        content: `Produto: **${product.name}**\nID: \`${product.id}\`\nEscolha o plano para abrir a sessão de upload TXT.`,
        components: [planSelect(product, 'admin_upload_stock_plan_select', 'Escolha o plano do upload')]
      });
    }

    if (interaction.customId === 'admin_remove_stock_select') {
      if (!isAdmin(interaction)) return interaction.reply({ content: 'Sem permissão.', ephemeral: true });
      const product = getProductById(interaction.values[0]);
      if (!product) return interaction.update({ content: 'Produto não encontrado.', components: [] });
      return interaction.update({
        content: `Produto: **${product.name}**\nID: \`${product.id}\`\nEscolha o plano para remover stock.`,
        components: [planSelect(product, 'admin_remove_stock_plan_select', 'Escolha o plano para remover stock')]
      });
    }

    if (interaction.customId === 'admin_add_stock_plan_select') {
      if (!isAdmin(interaction)) return interaction.reply({ content: 'Sem permissão.', ephemeral: true });
      const [productId, planKey] = interaction.values[0].split(':');
      const product = getProductById(productId);
      const plan = getPlan(product, planKey);
      if (!product || !plan) return interaction.update({ content: 'Plano inválido.', components: [] });

      const modal = new ModalBuilder()
        .setCustomId(`stock_modal:${product.id}:${plan.key}`)
        .setTitle(`Add stock • ${product.id}`);

      const textInput = new TextInputBuilder()
        .setCustomId('keys_input')
        .setLabel(`Cole as keys do plano ${plan.label}`)
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(true)
        .setPlaceholder('Uma key por linha');

      modal.addComponents(new ActionRowBuilder().addComponents(textInput));
      return interaction.showModal(modal);
    }

    if (interaction.customId === 'admin_upload_stock_plan_select') {
      if (!isAdmin(interaction)) return interaction.reply({ content: 'Sem permissão.', ephemeral: true });
      const [productId, planKey] = interaction.values[0].split(':');
      const product = getProductById(productId);
      const plan = getPlan(product, planKey);
      if (!product || !plan) return interaction.update({ content: 'Plano inválido.', components: [] });

      pendingUploads.set(`${interaction.guildId}:${interaction.user.id}`, {
        productId,
        planKey,
        channelId: interaction.channelId,
        expiresAt: Date.now() + UPLOAD_TIMEOUT_MINUTES * 60 * 1000
      });

      return interaction.update({
        content: [
          `Sessão de upload aberta para **${product.name} / ${plan.label}**.`,
          `ID do produto: \`${product.id}\``,
          `Envie **um arquivo .txt** neste canal em até **${UPLOAD_TIMEOUT_MINUTES} min**.`,
          'Cada linha do arquivo deve conter 1 key.',
          'Se preferir, você também pode colar as keys numa mensagem normal.'
        ].join('\n'),
        components: []
      });
    }

    if (interaction.customId === 'admin_remove_stock_plan_select') {
      if (!isAdmin(interaction)) return interaction.reply({ content: 'Sem permissão.', ephemeral: true });
      const [productId, planKey] = interaction.values[0].split(':');
      const product = getProductById(productId);
      const plan = getPlan(product, planKey);
      if (!product || !plan) return interaction.update({ content: 'Plano inválido.', components: [] });

      const modal = new ModalBuilder()
        .setCustomId(`remove_stock_modal:${product.id}:${plan.key}`)
        .setTitle(`Remover stock • ${product.id}`);

      const qtyInput = new TextInputBuilder()
        .setCustomId('remove_qty_input')
        .setLabel(`Quantidade para remover de ${plan.label}`)
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setPlaceholder('Digite um número');

      modal.addComponents(new ActionRowBuilder().addComponents(qtyInput));
      return interaction.showModal(modal);
    }

    if (interaction.customId === 'claim_plan_select') {
      const [productId, planKey] = interaction.values[0].split(':');
      const product = getProductById(productId);
      const plan = getPlan(product, planKey);
      if (!product || !plan) return interaction.update({ content: 'Produto/plano inválido.', components: [] });
      if (!hasProductRole(interaction.member, product)) return interaction.update({ content: 'Você não tem o cargo de acesso desse produto.', components: [] });

      const remainingAllowance = getRemainingUserAllowance(interaction.user.id, product.id, plan.key);
      const availableStock = countKeys(product.id, plan.key);

      return interaction.update({
        content: [
          `**Produto:** ${product.name}`,
          `**ID:** \`${product.id}\``,
          `**Plano:** ${plan.label}`,
          `**Seu limite agora:** ${remainingAllowance}/${CLAIM_LIMIT_PER_WINDOW}`,
          `**Stock atual:** ${availableStock}`,
          '',
          'Clique abaixo para informar a quantidade de 1 a 10.'
        ].join('\n'),
        components: [new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId(`open_qty_modal:${product.id}:${plan.key}`)
            .setLabel('Escolher quantidade')
            .setStyle(ButtonStyle.Primary)
        )]
      });
    }
  }

  if (interaction.isModalSubmit()) {
    if (interaction.customId.startsWith('qty_modal:')) {
      const [, productId, planKey] = interaction.customId.split(':');
      const quantity = safeInteger(interaction.fields.getTextInputValue('quantity_input'), 0);
      const product = getProductById(productId);
      const plan = getPlan(product, planKey);
      if (!product || !plan) return interaction.reply({ content: 'Produto/plano inválido.', ephemeral: true });
      if (!hasProductRole(interaction.member, product)) return interaction.reply({ content: 'Você não tem o cargo desse produto.', ephemeral: true });
      if (quantity < 1 || quantity > 10) return interaction.reply({ content: 'Digite uma quantidade entre 1 e 10.', ephemeral: true });

      const remainingAllowance = getRemainingUserAllowance(interaction.user.id, product.id, plan.key);
      const availableStock = countKeys(product.id, plan.key);

      return interaction.reply({
        content: [
          `**Produto:** ${product.name}`,
          `**ID:** \`${product.id}\``,
          `**Plano:** ${plan.label}`,
          `**Quantidade solicitada:** ${quantity}`,
          `**Seu limite restante agora:** ${remainingAllowance}/${CLAIM_LIMIT_PER_WINDOW}`,
          `**Stock atual:** ${availableStock}`,
          '',
          'Confirme abaixo para gerar as keys.'
        ].join('\n'),
        components: [confirmRow(product.id, plan.key, quantity)],
        ephemeral: true
      });
    }

    if (interaction.customId.startsWith('stock_modal:')) {
      if (!isAdmin(interaction)) return interaction.reply({ content: 'Sem permissão.', ephemeral: true });
      const [, productId, planKey] = interaction.customId.split(':');
      const product = getProductById(productId);
      const plan = getPlan(product, planKey);
      if (!product || !plan) return interaction.reply({ content: 'Produto/plano inválido.', ephemeral: true });

      const raw = interaction.fields.getTextInputValue('keys_input');
      const keys = raw.split(/\r?\n/).map(item => item.trim()).filter(Boolean);
      const result = appendKeys(product.id, plan.key, keys);

      await recordAction({
        type: 'stock_modal_add',
        title: '📦 Stock adicionado por modal',
        color: 0x22c55e,
        user: interaction.user,
        guild: interaction.guild,
        channelId: interaction.channelId,
        product,
        plan,
        quantity: result.added,
        lines: [
          `**Staff:** <@${interaction.user.id}>`,
          `**Produto:** ${product.name}`,
          `**ID:** \`${product.id}\``,
          `**Plano:** ${plan.label}`,
          `**Adicionadas:** ${result.added}`,
          `**Duplicadas ignoradas:** ${result.duplicatesSkipped}`
        ]
      });

      return interaction.reply({
        content: `Adicionado com sucesso: **${result.added}** key(s) em **${product.name} / ${plan.label}**.`,
        ephemeral: true
      });
    }

    if (interaction.customId.startsWith('remove_stock_modal:')) {
      if (!isAdmin(interaction)) return interaction.reply({ content: 'Sem permissão.', ephemeral: true });
      const [, productId, planKey] = interaction.customId.split(':');
      const product = getProductById(productId);
      const plan = getPlan(product, planKey);
      const qty = safeInteger(interaction.fields.getTextInputValue('remove_qty_input'), 0);
      if (!product || !plan) return interaction.reply({ content: 'Produto/plano inválido.', ephemeral: true });
      if (qty < 1) return interaction.reply({ content: 'Digite uma quantidade válida.', ephemeral: true });

      const result = removeKeys(product.id, plan.key, qty);

      await recordAction({
        type: 'stock_remove',
        title: '🗑️ Stock removido',
        color: 0xef4444,
        user: interaction.user,
        guild: interaction.guild,
        channelId: interaction.channelId,
        product,
        plan,
        quantity: result.removed,
        lines: [
          `**Staff:** <@${interaction.user.id}>`,
          `**Produto:** ${product.name}`,
          `**ID:** \`${product.id}\``,
          `**Plano:** ${plan.label}`,
          `**Removidas:** ${result.removed}`,
          `**Total atual:** ${result.totalAfter}`
        ]
      });

      return interaction.reply({
        content: `Removidas **${result.removed}** key(s) de **${product.name} / ${plan.label}**.`,
        ephemeral: true
      });
    }

    if (interaction.customId.startsWith('product_role_modal:')) {
      if (!isAdmin(interaction)) return interaction.reply({ content: 'Sem permissão.', ephemeral: true });
      const productId = interaction.customId.split(':')[1];
      const roleValueRaw = interaction.fields.getTextInputValue('role_input').trim();
      const roleId = roleValueRaw.replace(/[^0-9]/g, '');
      const product = getProductById(productId);
      if (!product) return interaction.reply({ content: 'Produto não encontrado.', ephemeral: true });
      if (!roleId) return interaction.reply({ content: 'Informe um ID de cargo válido.', ephemeral: true });
      const role = interaction.guild.roles.cache.get(roleId);
      if (!role) return interaction.reply({ content: 'Não encontrei esse cargo no servidor.', ephemeral: true });

      const updated = updateProduct(product.id, { requiredRoleId: role.id });

      if (updated.panelChannelId && updated.panelMessageId) {
        const panelChannel = await interaction.guild.channels.fetch(updated.panelChannelId).catch(() => null);
        const panelMessage = panelChannel ? await panelChannel.messages.fetch(updated.panelMessageId).catch(() => null) : null;
        if (panelMessage) {
          await panelMessage.edit({ embeds: [productPanelEmbed(updated)], components: productPanelRows(updated) }).catch(() => null);
        }
      }

      await recordAction({
        type: 'product_role_set',
        title: '🔐 Cargo do produto configurado',
        color: 0x3b82f6,
        user: interaction.user,
        guild: interaction.guild,
        channelId: interaction.channelId,
        product: updated,
        lines: [
          `**Staff:** <@${interaction.user.id}>`,
          `**Produto:** ${updated.name}`,
          `**ID:** \`${updated.id}\``,
          `**Cargo liberado:** <@&${role.id}>`
        ]
      });

      return interaction.reply({ content: `Cargo do produto **${updated.name}** atualizado para <@&${role.id}>.`, ephemeral: true });
    }

    if (interaction.customId.startsWith('product_edit_modal:')) {
      if (!isAdmin(interaction)) return interaction.reply({ content: 'Sem permissão.', ephemeral: true });
      const productId = interaction.customId.split(':')[1];
      const product = getProductById(productId);
      if (!product) return interaction.reply({ content: 'Produto não encontrado.', ephemeral: true });

      const name = interaction.fields.getTextInputValue('name_input').trim();
      const emoji = interaction.fields.getTextInputValue('emoji_input').trim();
      const description = interaction.fields.getTextInputValue('description_input').trim();
      const supportText = interaction.fields.getTextInputValue('support_input').trim();
      if (!name) return interaction.reply({ content: 'O nome do produto não pode ficar vazio.', ephemeral: true });

      const updated = updateProduct(product.id, {
        name: name.slice(0, 100),
        emoji: emoji.slice(0, 10),
        description: description.slice(0, 400),
        supportText: supportText.slice(0, 400)
      });

      await recordAction({
        type: 'product_edit',
        title: '🛠️ Produto editado',
        color: 0x8b5cf6,
        user: interaction.user,
        guild: interaction.guild,
        channelId: interaction.channelId,
        product: updated,
        lines: [
          `**Staff:** <@${interaction.user.id}>`,
          `**Produto:** ${updated.name}`,
          `**ID:** \`${updated.id}\``,
          `**Emoji:** ${updated.emoji || 'nenhum'}`
        ]
      });

      if (updated.panelChannelId && updated.panelMessageId) {
        const panelChannel = await interaction.guild.channels.fetch(updated.panelChannelId).catch(() => null);
        const panelMessage = panelChannel ? await panelChannel.messages.fetch(updated.panelMessageId).catch(() => null) : null;
        if (panelMessage) {
          await panelMessage.edit({ embeds: [productPanelEmbed(updated)], components: productPanelRows(updated) }).catch(() => null);
        }
      }

      return interaction.reply({ content: `Produto **${updated.name}** atualizado.`, ephemeral: true });
    }
  }
});

client.login(process.env.DISCORD_TOKEN);
