const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  EmbedBuilder
} = require('discord.js');
const { loadProducts } = require('./products');
const { countKeys } = require('./stock');

function adminHubEmbed() {
  return new EmbedBuilder()
    .setColor(0x8b5cf6)
    .setTitle('💎 Setup de Painéis')
    .setDescription([
      'Central premium do bot de geração de keys.',
      '',
      'Tudo aqui funciona por **botões + select menu + modal**.',
      'Use os botões abaixo para publicar painéis, editar produtos e gerenciar stock.'
    ].join('\n'));
}

function adminHubRows() {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('admin_publish_panel').setLabel('Publicar painel de produto').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('admin_edit_product').setLabel('Editar produto').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('admin_set_role').setLabel('Setar cargo do produto').setStyle(ButtonStyle.Secondary)
    ),
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('admin_view_stock').setLabel('Ver stock').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('admin_add_stock').setLabel('Adicionar stock por modal').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('admin_upload_stock').setLabel('Upload stock TXT').setStyle(ButtonStyle.Success)
    ),
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('admin_remove_stock').setLabel('Remover stock').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('admin_refresh_hub').setLabel('Atualizar painel admin').setStyle(ButtonStyle.Secondary)
    )
  ];
}

function productSelect(customId, placeholder = 'Selecione o produto') {
  const products = loadProducts();
  const options = products.slice(0, 25).map(product => ({
    label: product.name.slice(0, 100),
    description: `ID ${product.id}`.slice(0, 100),
    value: product.id,
    emoji: product.emoji || undefined
  }));

  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(customId)
      .setPlaceholder(placeholder)
      .addOptions(options)
  );
}

function planSelect(product, customId, placeholder = 'Selecione o plano') {
  const options = product.plans.map(plan => ({
    label: plan.label,
    description: `Produto ${product.id}`,
    value: `${product.id}:${plan.key}`
  }));

  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(customId)
      .setPlaceholder(placeholder)
      .addOptions(options)
  );
}

function productPanelEmbed(product) {
  const plansText = product.plans.map(plan => `• ${plan.label}`).join('\n');
  return new EmbedBuilder()
    .setColor(0xec4899)
    .setTitle(`${product.emoji || '🎟️'} ${product.name}`)
    .setDescription([
      product.description || 'Painel de geração de keys.',
      '',
      `**ID:** \`${product.id}\``,
      `**Cargo necessário:** ${product.requiredRoleId ? `<@&${product.requiredRoleId}>` : '`não configurado`'}`,
      '',
      '**Planos disponíveis**',
      plansText || 'Sem planos'
    ].join('\n'));
}

function productPanelRows(product) {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`open_generator:${product.id}`).setLabel('Gerar Key').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`view_plans:${product.id}`).setLabel('Ver Planos').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`product_info:${product.id}`).setLabel('Informações').setStyle(ButtonStyle.Primary)
    )
  ];
}

function stockEmbed(product) {
  const lines = product.plans.map(plan => `**${plan.label}:** ${countKeys(product.id, plan.key)} key(s)`);
  return new EmbedBuilder()
    .setColor(0x22c55e)
    .setTitle(`📦 Stock • ${product.name}`)
    .setDescription([
      `**ID:** \`${product.id}\``,
      `**Cargo:** ${product.requiredRoleId ? `<@&${product.requiredRoleId}>` : '`não configurado`'}`,
      '',
      ...lines
    ].join('\n'));
}

function planOverviewEmbed(product) {
  const lines = product.plans.map(plan => `• **${plan.label}**`);
  return new EmbedBuilder()
    .setColor(0x3b82f6)
    .setTitle(`📋 Planos • ${product.name}`)
    .setDescription(lines.join('\n'));
}

function infoEmbed(product) {
  return new EmbedBuilder()
    .setColor(0xf59e0b)
    .setTitle(`ℹ️ Informações • ${product.name}`)
    .setDescription([
      `**ID:** \`${product.id}\``,
      `**Cargo de acesso:** ${product.requiredRoleId ? `<@&${product.requiredRoleId}>` : '`não configurado`'}`,
      '',
      product.supportText || 'Abra ticket com a equipe se precisar de suporte.'
    ].join('\n'));
}

function confirmRow(productId, planKey, quantity) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`confirm_claim:${productId}:${planKey}:${quantity}`)
      .setLabel('Confirmar geração')
      .setStyle(ButtonStyle.Success)
  );
}

module.exports = {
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
};
