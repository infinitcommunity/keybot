# Deploy no Northflank

## Variáveis mínimas
- `DISCORD_TOKEN`
- `OWNER_USER_ID`
- `GUILD_ID`
- `ADMIN_USER_IDS` (coloca o teu ID aqui no primeiro boot)
- `DATA_DIR=/app/runtime`

## Serviço
- Tipo: Combined service ou Deployment service usando o `Dockerfile`
- Porta pública: não precisa
- Build: Dockerfile da raiz
- Start: `npm start`

## Volume persistente
Cria um volume persistente e monta em `/app/runtime`.

Isso preserva:
- `data/products.json`
- `data/claims.json`
- `data/actions.json`
- `stock/*`

## Depois do primeiro boot
Entra no servidor e usa `/setup paineis`.
Tudo o resto tu configura por botão/select/modal.
