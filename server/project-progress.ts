import {relative,resolve,isAbsolute} from 'node:path';
export function projectDisplayPath(value:unknown,root:string){if(typeof value!=='string'||!value.trim())return '';const path=isAbsolute(value)?relative(root,value):value;if(!path)return '项目目录';if(path.startsWith('..')||isAbsolute(path)||path.includes('\\')||path.includes('\0'))return '项目文件';return path}
export function codeProgressMessage(value:unknown,root:string){const path=projectDisplayPath(value,root);return path?'生成 '+path:'正在生成代码…'}
