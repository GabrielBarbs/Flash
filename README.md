# Flash Dashboard API

Backend interno para integração dos dashboards da Flash Barretos com o IXC e PostgreSQL.

## Endpoints iniciais

- `GET /health`
- `GET /db-health`
- `GET /ixc-health`
- `GET /api/ixc/clientes/resumo`

## Segurança

Credenciais reais não devem ser versionadas. Use as variáveis de ambiente do Dokploy.

## Convites do Flash Comercial por e-mail

O cadastro de usuários comerciais envia um convite por Resend. O convite é de uso único, expira conforme `COMMERCIAL_INVITE_TTL_HOURS` (48 horas por padrão) e leva o usuário para uma página própria para criar a senha.

No serviço de backend do Dokploy, configure:

```env
RESEND_API_KEY=re_...
RESEND_FROM_EMAIL=Flash Comercial <noreply@dominio-verificado.com>
COMMERCIAL_APP_URL=https://monitoramento.flashbarretos.com.br/index.html?area=comercial
COMMERCIAL_INVITE_TTL_HOURS=48
```

O domínio usado em `RESEND_FROM_EMAIL` precisa estar verificado no Resend e com os registros DNS solicitados por ele. A chave deve ficar somente nas variáveis de ambiente do Dokploy; não deve ser commitada no repositório.
