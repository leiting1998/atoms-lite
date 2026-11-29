/** Outcome records only. Historical progress text and model plans are not execution evidence. */
export function executionRecords(run:{status:string;plan?:{phase?:string};events?:{seq?:number;message?:string;updatedAt?:number}[]}){
 const seen=new Set<string>();const records:{message:string;updatedAt?:number}[]=[];
 for(const event of run.events||[]){const text=event.message?.trim();if(!text)continue;
  let message:string|undefined;
  if(/^完成：(修改|写入)\s+\S/.test(text))message=text.replace(/^完成：修改\s+/,'已修改：').replace(/^完成：写入\s+/,'已写入：');
  else if(/^项目语法与引用检查通过/.test(text))message='项目语法与引用检查通过';
  else if(/^(修改已保存|已检查并保存修改)$/.test(text))message=text;
  else if(/^(失败：|执行未完成：|生成失败：)/.test(text))message=text;
  if(message&&!seen.has(message)){seen.add(message);records.push({message,updatedAt:event.updatedAt})}
 }
 if(run.status==='Succeeded'&&run.plan?.phase==='saved'&&!records.some(r=>/保存/.test(r.message)))records.push({message:'修改已保存'});
 return records;
}
