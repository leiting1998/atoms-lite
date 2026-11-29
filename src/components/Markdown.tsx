import React from 'react';
import {marked, type Token} from 'marked';
function safeLink(href:string){try{const url=new URL(href,'https://local.invalid');return ['https:','http:','mailto:'].includes(url.protocol)?href:undefined}catch{return undefined}}
/** Render parsed Markdown as React nodes: raw HTML stays text, never executable. */
export function Markdown({text}:{text:string}){
 function render(tokens:Token[]):React.ReactNode{return tokens.map((t:any,i:number)=>{
  const children=()=>render(t.tokens||[]);
  switch(t.type){
   case 'space':return null;
   case 'heading':return React.createElement(`h${t.depth}`,{key:i},children());
   case 'paragraph':return <p key={i}>{children()}</p>;
   case 'text':return <React.Fragment key={i}>{t.tokens?children():t.text}</React.Fragment>;
   case 'strong':return <strong key={i}>{children()}</strong>;
   case 'em':return <em key={i}>{children()}</em>;
   case 'del':return <del key={i}>{children()}</del>;
   case 'codespan':return <code key={i}>{t.text}</code>;
   case 'code':return <pre key={i}><code>{t.text}</code></pre>;
   case 'br':return <br key={i}/>;
   case 'hr':return <hr key={i}/>;
   case 'blockquote':return <blockquote key={i}>{children()}</blockquote>;
   case 'list':{const Tag=t.ordered?'ol':'ul';return <Tag key={i} start={t.ordered?t.start:undefined}>{t.items.map((item:any,n:number)=><li key={n}>{item.task&&<input type="checkbox" checked={item.checked} disabled/>}{render(item.tokens)}</li>)}</Tag>}
   case 'link':return <a key={i} href={safeLink(t.href)} target="_blank" rel="noopener noreferrer">{children()}</a>;
   case 'image':return <span key={i}>{t.text||'图片'}</span>;
   case 'table':return <div className="markdown-table" key={i}><table><thead><tr>{t.header.map((cell:any,n:number)=><th key={n}>{render(cell.tokens)}</th>)}</tr></thead><tbody>{t.rows.map((row:any[],n:number)=><tr key={n}>{row.map((cell:any,j:number)=><td key={j}>{render(cell.tokens)}</td>)}</tr>)}</tbody></table></div>;
   default:return <React.Fragment key={i}>{t.raw||t.text||''}</React.Fragment>;
  }
 })}
 return <div className="markdown-content">{render(marked.lexer(text,{gfm:true,breaks:true}))}</div>;
}
