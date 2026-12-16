# Nexo Fiscal
**Integração, auditoria e gestão fiscal.**

Projeto independente criado a partir do snapshot público do Portal-contabil (Fiscora), branch main, commit 61c477f de 27/11/2026. O repositório original não foi alterado; esta cópia não possui remoto configurado nem workflows legados de alteração automática.

## Executar localmente
Python 3:
```sh
python -m http.server 8080
```
Acesse http://localhost:8080/ (módulos ES e dados locais exigem HTTP, não file://).

## O que foi implementado nesta primeira versão
- Identidade Nexo Fiscal, menu lateral responsivo, painel de empresas e acesso rápido; a biblioteca original e seus módulos continuam acessíveis.
- Cadastro por CNPJ (os módulos legados que exigem 14 dígitos ainda não aceitam CNPJ alfanumérico), regime, UF, CNAE, inscrição e responsável; seleção compartilhada de competência.
- Acervo local opcional, indexado por CNPJ e mês, com carregamento explícito de arquivos compatíveis. IndexedDB; não sincroniza entre dispositivos. Cadastros em localStorage com exportação/importação JSON. Arquivos não são parte do backup cadastral.
- Conferência XML × SPED × Livro preservada, com registro local da situação e justificativa de ocorrências e inclusão do tratamento no Excel. Resumos por competência e empresa ficam no armazenamento do Nexo Fiscal.
- Fluxo integrado preservando competências distintas; mecanismos existentes de auditoria, memória de cálculo, pré-apuração e fechamento.
- F100/0150: preserva importador REST Goiânia e XML/ZIP; acrescenta importador municipal de planilhas e PDFs tabelados **compatíveis** com mapeamento explícito, controles de quantidade/total em PDF e validação de município do participante via tabela IBGE. PDFs não reconhecidos são rejeitados, nunca convertidos por suposição; OCR e novos formatos PDF exigem implementação específica e amostras.
- Assistente de entradas mantido; nova ficha de revisão humana para saídas, devoluções, transferências, bonificações, industrialização, comércio exterior, operações rurais, ST, DIFAL, IBS/CBS e serviços. Não automatiza tratamentos legais ainda não validados.
- Nomes de chaves de armazenamento separados do Fiscora. Regras e tabelas antigas não foram atualizadas automaticamente.

## Testes
```sh
node --test tests/*.test.mjs
```
61 testes originais e adicionais para cadastro, isolamento de revisão, transferência de competência, leitura ZIP e importação municipal passaram com dados de teste. A tentativa de homologação visual nesta sessão foi bloqueada pelo ambiente de navegador local. A homologação com documentos anonimizados de diferentes prefeituras, Browser/UI, cálculos do PVA e revisão legal permanecem necessárias.

## Privacidade e implantação pública
O código pode ser público; documentos de clientes devem permanecer privados. A plataforma não é um serviço multiusuário autenticado. Não coloque informações de empresas, chaves, certificados, credenciais ou backups no GitHub. Não use documentos reais em dispositivos compartilhados. O acervo é local e pode ser removido pelo operador. Os leitores ZIP e PDF usam componentes locais; consultas cadastrais externas herdadas ainda precisam ser revisadas para uma operação de produção; a consulta cadastral automática do F100 fica desmarcada por padrão. O software oferece apoio à revisão, não valida direito a crédito, não substitui legislação, PVA ou consulta oficial.

## Publicar em novo repositório
Crie um repositório público vazio chamado `nexo-fiscal` no GitHub. Faça upload desta árvore do projeto **sem modificar o Portal-contabil**, ou configure um remoto apontando somente para o novo repositório. Em Settings → Pages, selecione GitHub Actions; o workflow de publicação é manual, e executa testes primeiro. Nenhum workflow antigo de migração ou atualização foi copiado.

### REST municipal, inclusive foto e print

O fluxo F100/0150 permite importar PDFs textuais, PDFs escaneados, fotos/prints (JPG, PNG, WEBP, BMP), CSV, TSV e planilhas, além dos XMLs/ZIPs. O OCR usa Tesseract.js no navegador e baixa o motor e o idioma português na primeira utilização. Nenhum relatório é enviado a um serviço de OCR. O importador trabalha com cabeçalhos, leiautes tabelados e leitura por linha; campos ausentes exigem confirmação ou preenchimento manual. O Portal Nacional NFS-e pode não exibir o número da nota: a importação aceita essa ausência somente após confirmação explícita, preservando data de emissão e competência e sem fabricar um número. Verifique os dados da empresa, situação de cada documento, valores e abrangência do lote. O município da contraparte deve ser validado pelo código IBGE/cidade e UF ou conferido separadamente.

#### Conferência de situação

Para o Portal Nacional NFS-e, o OCR usa também as posições das linhas e os indicadores de documento verde/vermelho da coluna Situação. A leitura do vermelho exclui a nota; o verde sugere situação ativa. Um indicador azul, ilegível, ausente ou não reconhecido fica pendente. O significado das cores pode variar em outras prefeituras: nesses casos, use situação textual ou confirmação individual. Nenhuma linha municipal pendente é gerada no F100/0150; canceladas, substituídas e inutilizadas são excluídas, inclusive em duplicidades com a mesma identificação. A revisão de cada lançamento continua necessária antes da exportação.
