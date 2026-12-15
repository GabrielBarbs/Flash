# Flash Dashboard API

Backend interno para integração dos dashboards da Flash Barretos com o IXC e PostgreSQL.

## Endpoints iniciais

- `GET /health`
- `GET /db-health`
- `GET /ixc-health`
- `GET /api/ixc/clientes/resumo`

## Segurança

Credenciais reais não devem ser versionadas. Use as variáveis de ambiente do Dokploy.
