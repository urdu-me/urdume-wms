# URDUME WMS

Sistema de gestão de armazém (WMS) da **URDUME** para coletor de dados e desktop web.
Aplicação full-stack em **Next.js (App Router, TypeScript)**: frontend PWA na pasta `public/` e API em Route Handlers (`app/api/[...path]/route.ts`). Banco em SQLite — local via `node:sqlite` ou remoto no **Cloudflare D1**.

## Recursos

- **Estrutura** — zonas (armazenagem, picking, recebimento, expedição…), posições com rua/coluna/nível, capacidade de paletes, status e geração em lote.
- **Produtos** — catálogo com unidade, código de barras, controles de lote/validade, vida útil, peso e empilhamento máximo.
- **Recebimento** — entrada de paletes com lote, validade e quantidade; endereçamento automático em posição de armazenagem compatível (produto, capacidade, empilhamento, lote/validade e produto fixo) e etiquetas geradas a partir do modelo padrão.
- **Paletes avulsos** — alocação em lote com destino por linha (ou destino em massa), validação de capacidade e produto fixo, e impressão das etiquetas na sequência.
- **Movimentação** — transferências horizontais, verticais ou combinadas, classificadas automaticamente pelo endereço (rua/coluna × nível), com pré-visualização do trajeto.
- **Picking (FEFO)** — sugestões de abastecimento pela menor validade, ignorando vencidos e origens já em posição de picking; baixa pela quantidade alvo da face.
- **Mapa do armazém** — visão por zona, rua, coluna e nível com ocupação, posições de picking e bloqueios; detalhe dos paletes ao tocar.
- **Relatórios** — validade do estoque com criticidade ajustável (`crítico ≤ N dias`, `atenção ≤ N dias`), quantidades agrupadas por produto/posição/lote e exportação CSV.
- **Etiquetas** — editor visual completo em milímetros: arraste e redimensione elementos por alças, alinhe, ajuste camadas, grade, zoom e desfazer/refazer; edite textos, código de barras Code 39 e molduras (fontes, cores, fundo, bordas, rotação e opacidade), com os dados do produto armazenado (SKU, nome, código de barras, descrição, unidade e peso) e do palete (lote, validade, quantidade, endereço e zona). Impressão em rolo térmico (1 por página) ou folha A4.
- **Usuários & papéis** — permissões granulares por papel, proteção do papel Administrador e da própria conta, troca de senha pelo próprio usuário.

## Requisitos

- **Node.js 24 ou superior** e `npm install` (Next.js 16, React 19 e TypeScript).

## Como rodar

```bash
npm install
npm run dev        # http://localhost:3000 (Next.js dev)
# Para o coletor na rede local: npx next dev -H 0.0.0.0 -p 3000
npm run build && npm start   # build + servidor de produção local (porta 3000)
```

Sem configuração extra o app usa o SQLite local: no primeiro acesso o banco `data/wms.db` é criado e populado com papéis, permissões e o administrador inicial. Para usar o **Cloudflare D1**, veja a seção abaixo.

| Acesso inicial | Valor |
| --- | --- |
| E-mail | `admin@urdume.dev` |
| Senha | `urdume123` |

> Troque a senha do administrador em **Configurações → Trocar senha** (ou defina `WMS_ADMIN_PASSWORD` antes do primeiro start).

### Demonstração

```bash
npm run demo       # popula o banco com armazém de exemplo (zonas, 43 posições, 23 paletes, produtos e validades)
npm run dev
```

O `npm run demo` é idempotente: se já houver zonas cadastradas, não altera nada. Ele também cria usuários de exemplo para cada papel:

| E-mail | Senha | Papel |
| --- | --- | --- |
| `supervisor@urdume.dev` | `super123` | Supervisor |
| `operador@urdume.dev` | `oper123` | Operador |
| `consulta@urdume.dev` | `consulta123` | Consulta |

### Testes

```bash
npm test           # 12 testes de integração da API (sobe `next dev` efêmero em porta aleatória, sempre em SQLite local)
```

## Cloudflare D1 (produção)

O app fala com o D1 pela API REST do Cloudflare usando `fetch` nativo, sem SDK. Configure **no servidor** (variáveis de ambiente ou arquivo `.env` na raiz, que é ignorado pelo git):

| Variável | Descrição |
| --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | Account ID do Cloudflare |
| `CLOUDFLARE_D1_DATABASE_ID` | ID (UUID) do banco D1 |
| `CLOUDFLARE_API_TOKEN` | Token de API do Cloudflare com permissão **D1:Edit** (somente no servidor — nunca no frontend nem no repositório) |
| `WMS_STORAGE` | `d1` força o D1; `sqlite` força o arquivo local; vazio detecta o D1 automaticamente quando as três variáveis acima existirem |

Passos: crie o banco (`npx wrangler d1 create urdume-wms` ou pelo painel), crie um API Token em *My Profile → API Tokens* com *D1:Edit*, copie Account ID e Database ID e preencha as variáveis. No próximo `npm start` (ou `npm run demo`) o schema (`CREATE TABLE IF NOT EXISTS`) e o seed inicial são aplicados automaticamente. Para voltar ao SQLite local, use `WMS_STORAGE=sqlite` (ou remova as variáveis do D1).

Observações:

- Cada consulta/transação é uma chamada HTTPS ao D1 (~50–200 ms). O código agrupa escritas relacionadas em `batch` atômico (alocação em lote, movimentação, etiquetas, geração de posições em blocos) e evita N+1 nas listagens.
- O D1 não aceita `BEGIN`/`COMMIT` via API: transações são feitas com `batch` (tudo ou nada). A geração de posições em lote é enviada em blocos de 200 posições; uma falha no meio de uma geração muito grande pode deixar os blocos anteriores aplicados (os códigos são validados antes).
- ### Deploy na Vercel

O repositório é um projeto Next.js e pode ser importado diretamente na Vercel (sem Root Directory especial). Configure em **Settings → Environment Variables**:

- `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_D1_DATABASE_ID`, `CLOUDFLARE_API_TOKEN` (D1 — obrigatório em produção, pois o filesystem da função é efêmero)
- `WMS_STORAGE=d1` (opcional; com as três variáveis acima o D1 é detectado automaticamente)
- `WMS_ADMIN_NAME`, `WMS_ADMIN_EMAIL`, `WMS_ADMIN_PASSWORD` (usados só ao criar o banco/primeiro seed)

O cookie de sessão recebe `Secure` automaticamente quando `VERCEL=1` (ou defina `WMS_SECURE_COOKIE=1`). Após salvar as variáveis, faça um novo deploy. O frontend estático (`public/`) e a API (`app/api/[...path]/route.ts`) sobem juntos no mesmo projeto.

## Configuração por variáveis de ambiente

| Variável | Padrão | Descrição |
| --- | --- | --- |
| `WMS_STORAGE` | detectado | `sqlite` (arquivo local) ou `d1` (Cloudflare D1) |
| `WMS_DB` | `data/wms.db` | Caminho do arquivo SQLite local |
| `CLOUDFLARE_ACCOUNT_ID` | — | Account ID do Cloudflare (D1) |
| `CLOUDFLARE_D1_DATABASE_ID` | — | ID do banco D1 |
| `CLOUDFLARE_API_TOKEN` | — | Token com permissão D1:Edit (apenas servidor) |
| `CLOUDFLARE_API_BASE` | `https://api.cloudflare.com/client/v4` | Base da API Cloudflare (testes/override) |
| `WMS_ADMIN_NAME` | `Administrador` | Nome do administrador criado no seed |
| `WMS_ADMIN_EMAIL` | `admin@urdume.dev` | E-mail do administrador criado no seed |
| `WMS_ADMIN_PASSWORD` | `urdume123` | Senha do administrador criado no seed |
| `WMS_SECURE_COOKIE` | — | `1` adiciona `Secure` ao cookie de sessão (use atrás de HTTPS) |

Cookies de sessão são `HttpOnly`, `SameSite=Lax`, com validade de 12 horas. Senhas são armazenadas com `scrypt` e sal individual.
As variáveis podem ser definidas no ambiente (inclusive no painel da Vercel) ou em um arquivo `.env` / `.env.local` na raiz — ambos ignorados pelo git. Porta/host do servidor local são definidos no CLI do Next (`next dev -p 3000 -H 0.0.0.0`).

## Permissões

As permissões são atribuídas aos papéis em **Usuários & papéis → Papéis** (o papel **Administrador** é do sistema e tem acesso total).

| Permissão | Libera |
| --- | --- |
| `dashboard.view` | Visão geral |
| `structure.view` / `structure.manage` | Consultar / cadastrar e editar zonas e posições |
| `products.view` / `products.manage` | Consultar / cadastrar e editar produtos |
| `receiving.manage` | Recebimento de paletes |
| `pallets.manage` | Paletes avulsos, alocação em lote e edição |
| `movements.manage` | Movimentação entre posições e histórico |
| `picking.manage` | Picking (FEFO) e abastecimento |
| `map.view` | Mapa do armazém |
| `reports.view` | Relatórios de validade e estoque |
| `labels.manage` | Editar modelos de etiqueta (imprimir é liberado para qualquer usuário autenticado) |
| `users.manage` | Usuários, papéis e permissões |
| `settings.manage` | Ajustar criticidade de validade em Configurações |

Papéis iniciais: **Administrador** (`*`), **Supervisor**, **Operador** e **Consulta**.

## Fluxo operacional

1. **Cadastros** — crie zonas e posições (use *Gerar em lote*: `posição`, `corredor`, `coluna`, `nível` e prefixo/código) e os produtos com seus controles.
2. **Recebimento** — registre o palete com produto, lote, validade e quantidade. Anote ou escaneie o código gerado (`PLT-00001`).
3. **Paletes avulsos** — selecione os paletes, escolha o destino de cada linha (ou *Aplicar destino* para os selecionados) e clique em *Alocar selecionados*. Ao final, imprima as etiquetas em lote.
4. **Movimentação** — informe o palete e o destino; o sistema mostra o trajeto e se o movimento é horizontal, vertical ou combinado.
5. **Picking (FEFO)** — abasteça cada face com a origem sugerida de menor validade; faces abaixo do mínimo aparecem na Visão geral.
6. **Mapa** — navegue pelo armazém e toque em uma posição para ver os paletes.
7. **Relatórios** — acompanhe vencidos, críticos e atenção; ajuste a criticidade em Configurações ou direto no atalho do relatório. Exporte CSV quando precisar.
8. **Etiquetas** — crie modelos próprios em milímetros, arraste os elementos e teste a impressão.

## PWA e coletor de dados

- O app é instalável (manifest + service worker). O service worker guarda apenas os arquivos estáticos do app; **requisições `/api/` nunca são cacheadas**.
- Para usar no coletor na mesma rede, acesse `http://<ip-do-servidor>:3000` (ou a URL HTTPS da Vercel). Para instalação como PWA com service worker em outros dispositivos, sirva via HTTPS (o `localhost` é exceção).
- Os campos são dimensionados para toque (alvos ≥ 44 px), e a navegação vira gaveta em telas estreitas.
- A impressão de etiquetas usa a caixa de diálogo do navegador: escolha *Rolo térmico (1 por página)* para impressora de etiquetas ou *Folha A4* para impressão em folha.

## Estrutura do projeto

```
app/        Next.js App Router — `app/api/[...path]/route.ts` (Route Handler catch-all da API)
lib/        db.js (SQLite/D1), app.js (despacho e sessão), routes.js (endpoints), http.js, permissions.js
public/     PWA estático (index.html, styles.css, sw.js, manifest, js/ e js/pages/)
scripts/    seed-demo.js (dados de demonstração) e make-icons.js (ícones PNG)
tests/      api.test.js (integração da API com node:test contra `next dev`)
data/       banco SQLite local (ignorado pelo git)
```

## Notas de segurança

- A API valida sessão e permissões em todas as rotas; a interface apenas oculta o que o papel não pode usar.
- Códigos de barras de paletes e posições usam Code 39 (letras maiúsculas, dígitos, `- . espaço $ / + %`).
- Não há HTTPS embutido no servidor local: para expor além da rede local, coloque atrás de um proxy reverso com TLS e defina `WMS_SECURE_COOKIE=1` (na Vercel, TLS e cookie `Secure` são automáticos).
- SQLite local: faça backup do arquivo `data/wms.db` (SQLite em modo WAL; copie também `-wal`/`-shm` com o servidor parado, ou use `sqlite3 .backup`).
- Cloudflare D1: use o **Time Travel** do painel do D1 para restaurar pontos no tempo; não coloque `CLOUDFLARE_API_TOKEN` no frontend, em logs ou em arquivos versionados. Em caso de vazamento, revogue o token no Cloudflare.
