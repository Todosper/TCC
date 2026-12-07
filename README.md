# Fórum / FAQ — IFSul Campus Bagé

Sistema web de fórum de discussões, perguntas frequentes (FAQ) e sugestões para a comunidade do IFSul Campus Bagé.

**Tecnologias:** Node.js, Express 4, EJS, MongoDB (Mongoose), Firebase Authentication (e-mail de confirmação e redefinição de senha).

## Variáveis de ambiente

Todas estão descritas em `.env.example`. As principais: `MONGODB_URI`, `SESSION_SECRET`, `FIREBASE_API_KEY`, `FIREBASE_SERVICE_ACCOUNT`, `ALLOWED_EMAIL_DOMAINS` e, para o login com o Google, `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET`.

## Estrutura

| Pasta | Conteúdo |
| --- | --- |
| `routes/` | Rotas: autenticação, fórum/FAQ/sugestões, perfil, notificações, páginas informativas e painel admin |
| `models/` | Modelos do MongoDB |
| `middleware/` | Autenticação, CSRF, limite de tentativas |
| `helpers/` | Utilitários (e-mail, busca, paginação, Firebase, notificações...) |
| `views/` | Páginas EJS (`partials/` guarda os trechos reutilizados) |
| `public/` | CSS e JavaScript do navegador |

## Sugestões para o Campus

O Fórum é o lugar da conversa; as sugestões são o canal formal de pedidos, com resposta da direção.

- **Meta de apoios:** ao chegar em `SUGGESTION_SUPPORT_GOAL` apoios (padrão 20), a direção é avisada e se compromete a responder em até `SUGGESTION_RESPONSE_DAYS` dias (padrão 15). O compromisso não é desfeito se alguém retirar o apoio depois.
- **Resposta da direção:** em `/admin/sugestoes/:id` o administrador define o andamento, escreve a resposta pública, informa o setor responsável e, nas planejadas, a previsão de conclusão. O autor e todos que apoiaram são notificados.
- **Fila da direção:** a aba "Aguardando resposta" do painel lista as sugestões que atingiram a meta, da mais antiga para a mais nova, e destaca as que passaram do prazo.
- **Parecidas:** ao digitar o título, o formulário mostra sugestões já existentes para a pessoa apoiar em vez de duplicar.
- **Página própria:** `/sugestoes/:id` tem texto completo, resposta, linha do tempo e link para compartilhar. A lista aceita busca, categoria (as mesmas do Fórum) e o filtro "Aguardando a direção".
- **Do Fórum para as sugestões:** o autor de um tópico (ou um administrador) vê o botão "Transformar em sugestão", que abre o formulário já preenchido e liga as duas páginas.
- **Home:** a vitrine mostra as sugestões implementadas (ou as mais apoiadas, enquanto nenhuma foi implementada).
- Sugestões publicadas antes dessa atualização ganham a linha do tempo e a marca da meta automaticamente na primeira inicialização.

## Acessibilidade

O painel "Acessibilidade" (tema, tamanho do texto, contraste, destaque de links e botão de Libras) funciona em todas as páginas, e a página `/acessibilidade` descreve os recursos. O primeiro `Tab` em qualquer página leva ao link "Ir para o conteúdo".
