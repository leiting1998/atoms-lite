export type FileChange={path:string;kind:'added'|'modified'|'deleted';additions:number;deletions:number;hunks:{oldStart:number;newStart:number;lines:string[]}[]};
