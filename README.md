# 🌙 Lua Toon — leitura sob a luz da lua

Site de manhwas da Maria para postar seus próprios manhwas e de outros autores, no estilo de um portal de leitura (biblioteca, busca, favoritos, avaliações e comentários). O site começa **vazio** — nenhum manhwa vem cadastrado.

## O que o site tem

- **Página inicial:** destaque, atualizações recentes, mais bem avaliados e mais favoritados
- **Biblioteca:** busca por título/autora/sinopse, filtros por gênero, status e origem, ordenação por recentes, avaliação, favoritos ou A–Z
- **Página da obra:** capa, autora, sinopse, gêneros, status, lista de capítulos, média de avaliação e total de favoritos
- **Leitor de capítulos:** rolagem vertical das páginas, com capítulo anterior e próximo
- **Contas:** criar conta, entrar, sair e editar perfil (nome e bio)
- **Favoritos:** cada conta favorita os manhwas que quiser e vê sua lista
- **Avaliação:** de 1 a 5 estrelas, com média da comunidade
- **Comentários:** na obra e em cada capítulo
- **Continue lendo:** o site lembra o último capítulo lido de cada obra
- **Recomendações:** sugestões a partir dos gêneros dos seus favoritos
- **Postar (só a administradora):** criar, editar e apagar manhwas e capítulos, enviar capa e páginas como imagens, reordenar páginas

## Conta administradora

A administradora é quem pode postar manhwas e capítulos. Existem duas formas de ter uma conta admin:

1. **Pelas variáveis de ambiente** (recomendado): defina `ADMIN_EMAIL` e `ADMIN_PASSWORD` no `.env` (local) ou nas variáveis de ambiente da hospedagem. Na primeira inicialização, essa conta é criada automaticamente como admin. **Troque a senha padrão.**
2. **Primeira conta do site:** se não existir nenhuma conta, a primeira pessoa a se cadastrar vira administradora automaticamente.

> Credenciais de exemplo no `.env.example`: `admin@luatoon.com.br` — a senha é a que você definir em `ADMIN_PASSWORD`. Não deixe a senha de exemplo em produção.

## Rodar no seu computador

Pré-requisito: Node.js 20 ou mais recente.

```bash
cd lua-toon-deploy
cp .env.example .env
# Edite o .env e troque JWT_SECRET e ADMIN_PASSWORD
npm install
npm start
```

Abra http://localhost:3000 no navegador.

O banco de dados (SQLite) fica em `data/lua-toon.db` e as imagens enviadas em `data/uploads/`. Para recomeçar do zero, pare o servidor, apague `data/lua-toon.db` e o conteúdo de `data/uploads/covers` e `data/uploads/pages`, e inicie de novo.

## Publicar na Render (hospedagem fora do Muse)

O projeto já vem com `render.yaml` (Blueprint), configurado para o **plano gratuito** da Render.

> **Importante sobre o plano gratuito:** a Render não aceita disco persistente em serviço gratuito — um `render.yaml` com o bloco `disk:` e `plan: free` é rejeitado na hora do deploy. Por isso o arquivo vem **sem** o bloco `disk`. A consequência: no plano gratuito, o banco de dados (contas, favoritos, comentários) e as imagens enviadas ficam no armazenamento temporário e **somem quando o serviço reinicia ou é redeployado**. Ótimo para testar e ver o site no ar, mas não é onde deixar o Lua Toon definitivo.
>
> Para deixar permanente, troque `plan: free` por `plan: starter` (cerca de US$ 7/mês) e descomente o bloco `disk:` que está explicado no próprio `render.yaml`. Aí o site fica sempre ligado e os dados ficam guardados num disco de 1 GB.

1. Suba o código para um repositório no GitHub (crie um repositório novo e envie a pasta `lua-toon-deploy`).
2. Crie uma conta na Render (render.com) e clique em **New + → Blueprint**.
3. Conecte o repositório do GitHub e selecione-o. A Render vai ler o `render.yaml` e criar o serviço web `lua-toon`.
4. Quando pedir as variáveis de ambiente, confira:
   - `JWT_SECRET`: gerada automaticamente (não compartilhe).
   - `ADMIN_EMAIL`: `admin@luatoon.com.br` (ou o e-mail que você quiser para a conta admin).
   - `ADMIN_PASSWORD`: gerada automaticamente — **anote a senha gerada** na tela do serviço (aba Environment) ou troque por uma senha sua antes do primeiro deploy.
   - `DATA_DIR`: já vem como `/opt/render/project/src/data`.
5. Clique em **Apply** e aguarde o deploy. No plano gratuito, o primeiro deploy demora alguns minutos e o site pode "dormir" após um tempo sem acesso (ele acorda sozinho na próxima visita, com uma pequena demora).
6. Abra o endereço que a Render der (algo como `https://lua-toon.onrender.com`), crie/entrar com a conta admin e poste seu primeiro manhwa.

> Atenção: no plano gratuito, os dados somem a cada reinício/redeploy (não há disco persistente). Se o site crescer muito (muitas páginas de capítulos), considere o plano Starter com disco de 1 GB, aumentar o disco ou usar um armazenamento de imagens externo.

## Domínio próprio (ex.: luatoon.com.br)

Depois que o site estiver no ar na Render, você pode ligar um domínio próprio:

1. Registre o domínio no Registro.br. Um domínio `.com.br` custa **R$ 40 por ano** no Registro.br (valor de 2026, renovação pelo mesmo valor). Um `.com` custa em média de R$ 60 a R$ 120 por ano, dependendo do registrador.
2. Antes de comprar, confira se `luatoon.com.br` (ou `luatoon.com`) está livre no site do Registro.br ou do registrador.
3. Na Render, vá no serviço → **Settings → Custom Domains** → adicione seu domínio e siga as instruções de DNS que ela mostrar.
4. No Registro.br (ou no registrador), crie os registros DNS indicados pela Render e aguarde a propagação (pode levar algumas horas).
5. Depois, cadastre o site no Google Search Console para acompanhar se ele aparece nas buscas do Google — aparecer nas buscas leva tempo e depende de ter conteúdo publicado.

## Estrutura do projeto

```
lua-toon-deploy/
├── server.js          # Backend: Express + SQLite + JWT + uploads
├── package.json       # Dependências e script "npm start"
├── render.yaml        # Deploy na Render (Blueprint)
├── .env.example       # Variáveis de ambiente (copie para .env)
├── README.md          # Este arquivo
├── data/              # Banco de dados e uploads (não vai para o Git)
│   └── uploads/       # Capas e páginas dos capítulos
└── public/            # Frontend (HTML, CSS e JS)
    ├── index.html
    ├── styles.css
    └── app.js
```

## Tecnologias

Node.js, Express, SQLite (better-sqlite3), bcryptjs, JSON Web Token (JWT) e Multer para uploads. Frontend em HTML, CSS e JavaScript puro, sem framework.
