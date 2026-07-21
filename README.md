# Legacy API MCP

Bridge que expõe endpoints de uma API legada como *tools* de um servidor MCP (Streamable HTTP, stateless), com uma camada de autenticação configurável na frente. Projeto de estudo/validação técnica — nome puramente descritivo, sem pretensão de marca. Slug técnico: `legacy-api-mcp`.

1 instância = 1 IdP + 1 API legada. Escalar para outro cliente é subir outro `docker-compose` inteiro, não multi-tenant no mesmo processo.

## Responsabilidade do modo `forward` (leia antes de usar)

Quando `api.auth.type` é `"forward"`, o bridge **repassa o header `Authorization` recebido do cliente MCP para a API legada sem decodificar, validar ou alterar nada**. Toda a responsabilidade de validar identidade e aplicar escopo por usuário é da API legada, não deste bridge. Isso é uma decisão consciente de arquitetura, não uma omissão: o bridge não guarda estado de sessão nem interpreta claims — ele só transporta o header adiante.

## Arquitetura

- **Layer 1 (cliente MCP → bridge):** `idp.type` no manifesto seleciona uma de 5 estratégias (`oidc`, `none`, `static_token`, `jwt_external`, `basic`), todas implementando `AuthStrategy.authenticate(req)`. Resolvida por `src/auth/factory.ts`.
- **Layer 2 (bridge → API legada):** `api.auth.type` (`bearer`/`basic`/`none`/`forward`) injeta uma credencial de serviço (via `secret_ref`, nome de env var) ou repassa o header original (`forward`). Nunca ambos ao mesmo tempo.
- **Regra de boot:** `api.auth.type: "forward"` com `idp.type: "none"` falha a validação do manifesto — não existe header para repassar.
- **Manifesto (`config/api.json`):** único estado do sistema, validado inteiro com Zod no boot. Falha de validação derruba o `docker compose up`.
- **`/mcp`:** stateless — um `McpServer` novo é montado a partir do manifesto atual a cada requisição, então mudanças feitas no `/admin` aparecem no próximo `tools/list` sem reiniciar o processo.
- **`/admin`:** painel Pug+HTMX (sem SPA, sem build de frontend), protegido por HTTP Basic Auth com senha única (`ADMIN_PASSWORD`) — mecanismo **independente** do `idp.type` configurado para os clientes MCP. Cobre criação, listagem e remoção de `endpoints[]` (sem edição in-place) e teste de conexão; `idp`/`api` são editados diretamente no JSON.

## Como rodar

```bash
cp .env.example .env
# edite .env: ADMIN_PASSWORD e os secrets que seu idp.type/api.auth.type exigirem
docker compose up --build
```

`/admin` fica atrás do Caddy configurado no `Caddyfile` — troque o domínio de exemplo antes de ir para produção.

## Variáveis de ambiente

| Variável | Obrigatória quando | Descrição |
|---|---|---|
| `ADMIN_PASSWORD` | sempre | Senha única do painel `/admin`. |
| `ALLOW_INSECURE` | `idp.type: "none"` | Precisa ser `"true"` para o boot aceitar `idp.type: "none"`. |
| `STATIC_API_TOKEN` (nome livre, referenciado via `token_ref`) | `idp.type: "static_token"` | Bearer token fixo esperado dos clientes MCP. |
| `JWT_EXTERNAL_PUBLIC_KEY` (nome livre, via `public_key_ref`) | `idp.type: "jwt_external"` sem `jwks_url` | Chave pública (PEM SPKI ou JWK JSON) para verificar o JWT. |
| `LEGACY_API_TOKEN` (nome livre, via `secret_ref`) | `api.auth.type: "bearer"` | Token de serviço enviado à API legada. |
| `LEGACY_API_PASSWORD` (nome livre, via `secret_ref`) | `api.auth.type: "basic"` | Senha de serviço enviada à API legada. |
| `PORT` | não | Porta HTTP do bridge (padrão 3000). |
| `CONFIG_PATH` | não | Caminho do manifesto (padrão `./config/api.json`). |

## Fora de escopo (decisão consciente, não esquecimento)

Banco de dados externo, HashiCorp Vault/secret manager dedicado, broker de identidade (Dex/Keycloak), React/Angular/Vue/bundler de frontend, multi-tenancy no mesmo processo, Kubernetes, `jwt_local` (bridge emitindo tokens próprios) e mTLS.
