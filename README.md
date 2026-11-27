# Minhas Finanças — GitHub Pages + Google Sheets

Painel financeiro residencial, com todos os lançamentos feitos no site. A planilha serve apenas como armazenamento.

## Configuração necessária

### 1. Privacidade da planilha

- Planilha: `https://docs.google.com/spreadsheets/d/1iQuqP2wnrknq9w9idwErlYLJ_7uC0Y0D2lqFtzuHOEg`
- Proprietário: `guitaneto2@gmail.com`.
- Outros usuários permitidos: `yashasantos10@gmail.com` e `yashamsantos@gmail.com`.
- Manter o compartilhamento exclusivamente com esses três e-mails.
- Não usar a opção "Qualquer pessoa com o link".

### 2. Repositório GitHub

Na conta `TeacherYasha`, criar um repositório público chamado `minhas-financas`, sem substituir o site da Teacher Yasha.

Enviar `index.html`, `style.css`, `app.js`, `config.js` e `README.md` para a raiz do repositório. Em **Settings → Pages**, selecionar **Deploy from a branch → main → /(root)**. A URL prevista é `https://teacheryasha.github.io/minhas-financas/`.

### 3. Google Cloud OAuth

Na conta `guitaneto2@gmail.com`:

1. Abrir [Google Cloud Console](https://console.cloud.google.com/), criar ou selecionar um projeto para o site financeiro.
2. Ativar a **Google Sheets API** na biblioteca de APIs.
3. Em **Google Auth Platform**, configurar o consentimento OAuth. Usar o público externo e adicionar `guitaneto2@gmail.com`, `yashasantos10@gmail.com` e `yashamsantos@gmail.com` como usuários de teste enquanto o app estiver em teste.
4. Criar um **OAuth Client ID** para o tipo **Web application**.
5. Adicionar `https://teacheryasha.github.io` aos **Authorized JavaScript origins** (somente a origem, sem `/minhas-financas/`).
6. Copiar o Client ID que termina em `.apps.googleusercontent.com` e substituir `GOOGLE_CLIENT_ID` em `config.js`.
7. Publicar o `config.js` atualizado no GitHub e testar o login e uma gravação com as três contas.

O Google pode mostrar uma tela de consentimento solicitando acesso à planilha. A permissão `spreadsheets` permite acessar planilhas autorizadas por aquela conta, portanto revise o escopo antes de autorizar. Enquanto a tela de consentimento estiver em modo de teste, as autorizações podem expirar periodicamente e o Google pode impor limites de usuários de teste.

## Modelo de dados

O site utiliza a aba `Lancamentos` e as colunas A:S. As colunas A:N preservam o modelo original: ID, descrição, tipo, categoria, valor em reais, data do registro, vencimento, situação, número da parcela, total de parcelas, grupo, recorrente, registrado por, criado em.

As colunas O:S acrescentam **Quem pagou**, **Forma de pagamento**, **Tipo de gasto** (Casa/Pessoal), **Pessoa** (Crispim/Yasha, para despesas pessoais) e **Quantidade** opcional. A interface tem uma seção própria para gastos pessoais; os dados continuam na mesma tabela.

Formas de pagamento: Pix, Dinheiro, Débito, Crédito, Transferência, Boleto e Não informado. Nos registros históricos importados da planilha de setembro, a forma é marcada como Não informado, porque o arquivo original não contém essa informação.

**Valores em reais:** nos formulários de despesas e compras, os campos monetários aceitam valores como `100`, `100,50` e `R$ 1.234,56`. Ao sair do campo, a exibição é padronizada como `R$ 100,00` ou `R$ 1.234,56`. Os valores são convertidos em centavos no navegador e continuam gravados como números na planilha, sem alterar dados antigos.

O cadastro de uma compra parcelada cria um registro por mês e divide os centavos sem perda de arredondamento. Contas recorrentes são registradas para os próximos 24 meses.

### Registro detalhado de compras realizadas

A seção **Registrar compras** foi pensada para informar os produtos e valores de uma compra que **já aconteceu**. Ela utiliza a aba privada `ListasCompras`, com uma linha por registro. O site mantém nessa aba a identificação, a data do cadastro, a situação, os produtos em JSON, o ID do lançamento correspondente, quem criou, quem pagou, a forma de pagamento e a data da compra realizada. Não é necessário editar a planilha manualmente.

O usuário pode cadastrar uma compra do mercado já realizada e informar até 100 produtos com as quantidades e os preços pagos, sem precisar marcar itens como adquiridos. O total soma automaticamente todos os produtos informados. Durante o cadastro da nova compra, o **Enter do teclado numérico** adiciona outra linha de produto e posiciona o cursor para continuar digitando; o Enter principal mantém o comportamento normal. **Quando o usuário registra a compra nas finanças, é criada uma única despesa paga na categoria Mercado**, com a soma desses produtos. O detalhamento fica armazenado no registro da compra, que depois estará disponível para consulta. Compras antigas já finalizadas preservam os valores contabilizados na época. O botão **Reutilizar produtos em nova compra** copia os produtos para facilitar o cadastro de compras semelhantes.

O painel **Nosso limite de mercado**, dentro de Registro de compras, acompanha o teto de **R$ 250 por semana (domingo a sábado)** e **R$ 1.000 por mês**. Considera uma única vez os lançamentos de despesas **pagas** nas categorias Mercado e Alimentação, inclusive compras registradas pela lista de produtos. Mostra os valores usados e restantes, destacando excessos; é apenas informativo e não gera nem duplica lançamentos.

**Importante:** **Salvar produtos** guarda o registro em andamento, mas não cria uma despesa. Para contabilizar a despesa da compra já realizada, clique em **Registrar compra nas finanças**. A gravação usa uma requisição ao Google Sheets com a inclusão da despesa e a conclusão do registro na mesma operação, além de verificar previamente o ID da compra para reduzir o risco de duplicidade. Evite registrar simultaneamente a mesma compra em dois dispositivos.

## Áreas do site

O menu lateral usa apenas três grupos principais, com submenus expansíveis: **Geral**; **Contas** → Contas fixas, Parcelamentos e Gastos pessoais; **Registro de compras** → Nova compra e Histórico de compras. Clicar no título de um grupo abre sua visão geral, enquanto os subitens vão diretamente à área ou ao filtro correspondente. O extrato completo continua acessível pelo botão *Ver todos* na visão geral. As animações e o estado ativo acompanham as trocas de seção, inclusive no celular.

- **Visão geral:** despesas totais, despesas pagas, pendências, progresso dos pagamentos, gráfico de categorias e prévia de até seis despesas.
- **Lançamentos:** despesas do mês, pesquisa e edição dos registros.
- **Registro de compras:** **Nova compra** abre somente o editor de produtos (sem a lista lateral), com quantidades, preços pagos e lançamento de uma despesa única. **Histórico de compras** prioriza a lista das compras anteriores e abre os detalhes quando um registro é selecionado. Em uma compra já finalizada, clique **Editar compra registrada** para corrigir produtos, quantidades, preços, identificação, pagador, forma de pagamento ou data. O botão **Salvar alterações** atualiza, em uma única operação da API, o registro da compra na aba `ListasCompras` e a despesa correspondente na aba `Lancamentos`, preservando o mesmo ID e sem criar uma segunda despesa. **Cancelar edição** descarta as mudanças. Antes de salvar, o site confere se os registros continuam correspondendo à versão carregada, evitando sobrescrever alterações detectadas em outro dispositivo. A data de cadastro original permanece inalterada. A visão geral reúne as duas áreas.
- **Parcelamentos:** compras agrupadas, total, saldo pendente, barra de progresso, próximos vencimentos e controle individual de cada parcela.
- **Contas fixas:** lista de vencimentos recorrentes e contas já classificadas como aluguel, energia, água, internet ou contas do mês, com totais e confirmação de pagamento por conta. Exibir uma conta nessa área não a transforma automaticamente em recorrente.
- **Gastos pessoais:** despesas individuais de Crispim e Yasha, com filtros e totais separados.

Os controles das páginas continuam usando a mesma Planilha Google privada. A aba extra `ListasCompras` armazena exclusivamente o detalhamento dos produtos de cada compra; a aba `Lancamentos` permanece como fonte das despesas, sem repetir cada produto como uma despesa individual.

### Controle exclusivo de despesas

O site não cadastra nem exibe entradas de dinheiro. Registros antigos de receitas permanecem intactos na aba `Lancamentos`, mas são ignorados pelo aplicativo. As posições das linhas e o formato da planilha são preservados. O mês atual permanece selecionado ao entrar. O total de despesas inclui valores pagos e pendentes no mês de vencimento; o percentual de pagamento considera apenas os registros marcados como `Pago`.

## Experiência visual

A navegação usa menu horizontal no computador e menu lateral em telas pequenas. A troca de páginas tem uma transição discreta e automática, respeitando a preferência de movimento reduzido do dispositivo; não há controle para forçar animações.

## Segurança

- O GitHub Pages é público, mas **não carrega dados financeiros antes do login**.
- O e-mail no `config.js` apenas mostra uma mensagem amigável; a proteção efetiva dos dados vem do login Google e da lista de permissões da planilha. Nunca altere a planilha para acesso público.
- Não adicione senha, token OAuth, chave de serviço ou planilha com lançamentos reais ao repositório.
- O token de acesso permanece apenas na memória, sem armazenamento permanente no navegador. Para facilitar o retorno após atualizar a página, o site lembra somente o último e-mail autorizado (armazenado localmente) e oferece um botão de acesso rápido com `login_hint` e `prompt: ''`. O Google ainda exige um clique para emitir um novo token; há a opção **Usar outra conta Google**. Ao sair do site, o e-mail lembrado é removido.
- Os registros são enviados diretamente para a Google Sheets API. Não há Apps Script público com acesso irrestrito à planilha.
- Antes de adotar como controle principal da casa, teste com valores fictícios, confira a atualização no celular e computador, e configure backups periódicos da planilha no Drive.

## Estado atual

O site está publicado no GitHub Pages e o login com Google foi testado pelo proprietário. Os três e-mails da família estão autorizados na planilha e no site; os outros acessos permanecem bloqueados. Os dados anteriores e os registros históricos devem ser mantidos sem duplicação.


### Consulta de semanas no orçamento de compras

Em **Registro de compras**, o painel possui botões de **1ª semana**, **2ª semana** e assim por diante, conforme a quantidade de semanas que tocam o mês atual (inclusive a 5ª ou 6ª quando houver). Cada semana vai de **domingo a sábado**. A seleção altera tanto o valor do teto semanal de R$ 250 quanto o detalhamento de **Mercado e cozinha, Saúde, Lanches, Refeição fora e Outros**, além do total geral semanal. O **total mensal** e o teto de R$ 1.000 permanecem ancorados no mês atual e não mudam ao trocar de semana. Semanas nas bordas do mês podem começar no mês anterior ou terminar no seguinte, sempre respeitando domingo a sábado. A semana corrente aparece inicialmente selecionada, mas o usuário pode consultar as anteriores sem modificar registros.


### Categoria Outros nas compras

Em Registro de compras → Nova compra ou Editar compra registrada, a categoria **Outros** é oferecida junto com Mercado e cozinha, Saúde, Lanches e Refeição fora. Compras finalizadas com essa categoria compõem o total geral semanal e mensal, e um card separado para Outros mostra o valor semanal. **Outros não consome o teto de R$ 250 semanais nem de R$ 1.000 mensais do mercado**. Lançamentos avulsos de despesas da categoria geral Outros (sem vínculo com uma compra) não entram automaticamente no resumo de compras. As compras antigas conservam a classificação e podem ser reclassificadas pela edição do histórico.


### Categoria Moto

Em Registro de compras, a categoria **Moto** agrupa gasolina, óleo, manutenção e reparos: os itens são descritos na lista de produtos da compra. Ela aparece como card próprio no resumo semanal por categorias e entra no total geral da semana e do mês, **sem consumir os limites de mercado de R$ 250 semanais e R$ 1.000 mensais**. Despesas já pagas e lançadas diretamente em **Contas → Gasolina** ou na categoria **Moto** também aparecem nesse resumo, sem precisar cadastrar a mesma despesa outra vez. Gastos pendentes ficam fora. Os registros anteriores não são reescritos.

## Relatórios e novo visual (26/11/2026)

A central Relatórios combina todas as despesas pagas por categoria e os produtos de compras finalizadas vinculadas às despesas. O mês utiliza datas de calendário e a semana vai de domingo a sábado, inclusive nas fronteiras de mês. O comparativo utiliza o período imediatamente anterior. Despesas sem lista de produtos são discriminadas; as listas nunca são somadas novamente ao total financeiro. Divergências de valores e compras antigas sem medida são sinalizadas. As medidas são armazenadas no JSON dos produtos, sem alterações estruturais na planilha. Gramas e mililitros são convertidos para kg e L; dúzias para unidades. Produtos sem medida e pacotes permanecem separados. Os nomes são consolidados por grafia normalizada (acentos, caixa e espaços), sem adivinhar marcas ou equivalências. O botão PDF usa a impressão do navegador. A interface usa um tema único em palha neutra, verde-musgo e cinza-esverdeado, com tipografia Inter e navegação horizontal em telas grandes. Não há alternância de tema.

## Lista de abastecimento mensal

A primeira seção dos Relatórios lista os produtos por nome e unidade, com a quantidade total comprada exclusivamente no mês escolhido, em ordem alfabética. A lista é mensal mesmo quando o relatório financeiro está no modo semanal. Não há médias históricas nem itens de outros meses. Não são presumidas unidades em registros antigos, nem calculado consumo real a partir de estoque inexistente.

## Normalização de produtos nos relatórios

Os relatórios agrupam famílias conhecidas por dicionário de nomes e marcas, além de grafias equivalentes e conversões compatíveis. Os nomes originais continuam na compra e podem ser consultados na lista mensal. A medida explicitamente cadastrada tem prioridade sobre a medida escrita no nome; para pacote/unidade compatível, o tamanho explícito da embalagem pode ser multiplicado pela quantidade, e uma compra antiga de quantidade 1 sem medida pode receber a medida inequívoca do nome. Registros ambíguos permanecem separados. O campo opcional Nome no relatório permite corrigir a identificação de cada item no cadastro ou edição de compra, sem alterar o nome original, quantidade cadastrada ou subtotal. O dicionário é heurístico, não uma IA externa; marcas e nomes desconhecidos podem exigir correção. A normalização não altera os valores financeiros.

Padrão específico confirmado pela família: registros legados com nome exato Arroz ou Arroz Faccio (independentemente de caixa e espaços), sem medida e com quantidade inteira positiva, são tratados como 1 kg por unidade no relatório. As quantidades inferidas são identificadas na lista; as compras e os valores originais não são modificados. Não se estende o padrão a outros produtos nem a medidas explícitas.

Quando não há medida física identificada, a lista de abastecimento mostra o subtotal efetivamente pago, em reais, em vez de uma quantidade sem medida. Cebola, alho, batata, batata-doce, tomate e cenoura comprados com unidade genérica ou pacote sem peso identificado também aparecem pelo valor. Se houver compras do mesmo produto com peso e outras sem peso, uma única linha mostra a quantidade conhecida mais o valor das compras sem medida. Unidades e pacotes de outros produtos são preservados quando identificados. Nenhum registro ou valor financeiro é alterado.
