# Instalação e primeiro acesso

## Requisitos

- Node.js **20.19 ou superior**.
- npm compatível com a versão instalada do Node.js.
- Windows é o ambiente de operação documentado e homologado. Os comandos npm também podem funcionar em Linux/macOS; os arquivos `.bat` são específicos do Windows.
- Espaço em disco para banco, arquivos das campanhas e backups.

## Instalação por Git

```bash
git clone https://github.com/mestredsl-eng/mestreRPG.git
cd mestreRPG
npm install
npm run db:migrate
npm run build
```

No Windows, a primeira inicialização pode ser feita por `iniciar-mestre-rpg.bat`, que automatiza a instalação/compilação quando necessário, executa as etapas de inicialização e sobe o servidor.

## Iniciar no Windows

1. Abra a pasta do projeto.
2. Execute `iniciar-mestre-rpg.bat`.
3. Aguarde a confirmação de inicialização no console.
4. Abra `http://localhost:3001` no navegador.
5. Mantenha a janela do servidor aberta durante o uso.

Para acesso a partir de outro aparelho na mesma rede, use o IPv4 do computador servidor e a porta configurada, por exemplo `http://192.168.0.10:3001`. A liberação no Firewall deve ser feita apenas para a rede apropriada.

## Primeira conta

No primeiro acesso, crie a conta inicial. O guia operacional descreve que a primeira conta criada torna-se administradora global. Proteja suas credenciais e não compartilhe a conta administrativa com jogadores.

## Desenvolvimento local

```bash
npm run dev
```

O ambiente de desenvolvimento sobe o backend e o frontend Vite em paralelo. O endereço do frontend de desenvolvimento é `http://localhost:5173`, com proxy para API e Socket.IO.

## Encerrar

No Windows, use `parar-mestre-rpg.bat`. Também é possível usar `Ctrl+C` no terminal ou o controle de encerramento do painel administrativo. Evite encerrar o processo à força.

## Fontes

- [Primeira partida](https://github.com/mestredsl-eng/mestreRPG/blob/main/docs/PRIMEIRA-PARTIDA.md)
- [Guia operacional](https://github.com/mestredsl-eng/mestreRPG/blob/main/docs/GUIA-OPERACAO.md)