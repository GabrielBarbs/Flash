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

## Integração opcional do Comercial com o Opa! Suite

A integração começa desligada para preservar o ambiente atual. Quando habilitada, o CRM pode validar um atendimento do Opa! Suite e abrir o link direto configurado para ele. Se a integração estiver desativada, os botões continuam usando os canais atuais de telefone e WhatsApp.

Variáveis do backend:

```env
OPA_INTEGRATION_ENABLED=false
OPA_BASE_URL=https://opa.flashbarretos.com.br
OPA_API_TOKEN=
OPA_ATTENDANCE_URL_TEMPLATE=
```

O token deve ser criado em um usuário com permissões de API no Opa! Suite e configurado somente no Dokploy. A rota de atendimento deve ser confirmada no próprio Opa! antes de preencher `OPA_ATTENDANCE_URL_TEMPLATE`. Nenhuma mensagem é enviada automaticamente por essa integração.
