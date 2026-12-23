// O mapa precisa de WebGL. Sem ele (ou se um arquivo não chegar), a pessoa lê o motivo em vez de ver a tela vazia.
const aviso = document.getElementById("carregando");
const falhou = () => {
  aviso.innerHTML = `<span>A simulação não abriu neste navegador.<br>Tente pelo Chrome atualizado ou <a href="/">volte ao site</a>.</span>`;
  document.body.classList.add("sem-mapa");
};
if (document.createElement("canvas").getContext("webgl2") && window.maplibregl) import("./simulacao.js").catch(falhou);
else falhou();
