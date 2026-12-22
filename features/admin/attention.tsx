import { storeIssues, type Overview } from "./stores";

export function Attention({ overview, onOpen }: { overview: Overview; onOpen: (storeId: string) => void }) {
  const issues = storeIssues(overview);
  return <section className="adm-box" aria-labelledby="adm-attention">
    <div className="adm-box-head"><h2 id="adm-attention">Precisam de atenção</h2><span className="adm-count">{issues.length}</span></div>
    {issues.length === 0 ? <p className="adm-empty">Tudo certo com as lojas.</p> : <ul className="adm-issues">
      {issues.map(({ store, urgent, text }) => <li key={`${store.id}-${text}`}>
        <button type="button" onClick={() => onOpen(store.id)}>
          <span className={urgent ? "adm-mark urgent" : "adm-mark"} aria-hidden="true">!</span>
          <span><strong>{store.name}</strong><small>{text}</small></span>
          <span className="adm-see">Ver</span>
        </button>
      </li>)}
    </ul>}
  </section>;
}
