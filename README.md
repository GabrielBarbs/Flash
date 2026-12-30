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

A integração começa desligada para preservar o ambiente atual. Com a URL de cliente configurada, o CRM abre o painel correspondente do Opa! em uma nova aba, sem enviar mensagens ou alterar atendimentos. O token de API só é necessário no modo alternativo de validação por ID de atendimento.

Variáveis do backend:

```env
OPA_INTEGRATION_ENABLED=false
OPA_BASE_URL=https://opa.flashbarretos.com.br
OPA_API_TOKEN=
OPA_ATTENDANCE_URL_TEMPLATE=https://opa.flashbarretos.com.br/dashboards/customer/{customerId}
```

O `{customerId}` deve corresponder ao ID do cliente salvo no lead pelo vínculo/evento do Opa!. O token, quando usado para validação de atendimento, deve ficar somente no Dokploy. Nenhuma mensagem é enviada automaticamente por essa integração.


### Vínculo automático de leads pelo webhook do OPA

O CRM possui uma rota separada e protegida para receber eventos do OPA sem alterar os fluxos atuais:

```text
POST /api/comercial/opa/webhook
```

Configure no backend do Dokploy:

```env
OPA_WEBHOOK_SECRET=um-token-exclusivo-do-webhook
```

No OPA, em Configurações → Integrações → Webhooks, crie um webhook para essa rota e use exatamente o mesmo token no campo de assinatura. O OPA envia o header `X-Signature-SHA256`; o CRM valida a assinatura antes de aceitar o evento.

O vínculo é deliberadamente conservador: primeiro tenta o `contactId` já conhecido; depois normaliza o telefone brasileiro e procura um único lead existente. Sem correspondência ou com telefone duplicado, o CRM responde sem vincular. Ele não cria lead automaticamente nessa rota e não altera a produção do OPA.
