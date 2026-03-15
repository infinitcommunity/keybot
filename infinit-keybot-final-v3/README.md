# Infinit Key Bot Final

Bot Discord de geração de keys com **1 painel por produto**, **cargo por produto**, **slash `/setup paineis`**, **botões + select menu + modal**, **stock TXT**, **DM de logs pro owner** e **canal backup**.

## O que ele faz

- `/setup paineis` abre o hub admin ephemeral
- publica painel separado de cada produto no canal atual
- define cargo de acesso por produto
- edita nome/descrição/emoji do produto pelo Discord
- adiciona stock por modal
- abre sessão de upload `.txt` pelo Discord
- entrega keys por DM + `.txt`
- manda log completo na DM do owner e em canal backup
- limite por **usuário + produto + plano**
- padrão inicial com **15 produtos** e 4 planos por produto

## Como instalar

1. Extraia o zip
2. Preencha o `.env`
3. Rode `npm install`
4. Rode `npm start`
5. No Discord, use `/setup paineis`

## Fluxo admin

1. Use `/setup paineis`
2. Clique em **Publicar painel de produto**
3. Escolha o produto
4. O painel é publicado no canal atual
5. Use **Setar cargo do produto** para definir quem pode gerar
6. Use **Adicionar stock por modal** ou **Upload stock TXT**

## Fluxo cliente

1. Cliente entra no canal do produto
2. Clica em **Gerar Key**
3. Seleciona o plano
4. Informa a quantidade (1 a 10)
5. Recebe as keys na DM e em `.txt`

## Upload TXT

O Discord não deixa anexar arquivo dentro de modal. Então o fluxo é:

1. abrir o hub admin
2. clicar em **Upload stock TXT**
3. escolher produto e plano
4. o bot abre uma sessão de upload no canal atual
5. enviar o arquivo `.txt` ou colar as keys na mensagem

## Configuração importante

- `OWNER_USER_ID`: recebe logs completos na DM
- `KEY_LOG_CHANNEL_ID`: canal backup de geração de keys
- `LOG_CHANNEL_ID`: canal backup das ações admin
- `ADMIN_ROLE_IDS` e/ou `ADMIN_USER_IDS`: quem pode abrir e usar o hub admin
- `GUILD_ID`: se preencher, o slash command registra rápido só nesse servidor

## Estrutura de stock

Cada produto já vem com pasta pronta em `stock/`.
Cada plano usa 1 `.txt`.
Cada linha = 1 key.


## Deploy no Northflank

Esse projeto agora suporta `DATA_DIR` para salvar `data/` e `stock/` em volume persistente.

Passos:
1. Suba no Northflank usando o `Dockerfile` da raiz.
2. Crie um volume persistente e monte em `/app/runtime`.
3. Adicione `DATA_DIR=/app/runtime` nas variáveis de ambiente.
4. Defina no mínimo `DISCORD_TOKEN`, `OWNER_USER_ID`, `GUILD_ID` e `ADMIN_USER_IDS`.
5. Depois do boot, usa `/setup paineis`.
