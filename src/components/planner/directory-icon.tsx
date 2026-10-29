export function DirectoryIcon({name}:{name:'plus'|'search'|'bell'|'archive'|'close'}) {
  const paths={plus:<path d="M12 5v14M5 12h14"/>,search:<><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/></>,bell:<><path d="M5 17h14l-2-3V9a5 5 0 0 0-10 0v5l-2 3ZM10 20h4M12 2v2"/></>,archive:<><path d="M4 8h16v12H4zM3 4h18v4H3zM9 12h6"/></>,close:<path d="m6 6 12 12M6 18 18 6"/>};
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>;
}
