export default function TabView({text,font=18}){
  return <pre data-testid="tab-view" className="font-mono font-normal whitespace-pre overflow-x-auto leading-relaxed hyphens-none max-w-full" style={{fontSize:font,tabSize:4}}>{text||'(No tablature saved)'}</pre>;
}
