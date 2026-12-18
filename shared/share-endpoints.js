// Names returned by the two supported temporary tunnel services. Never accept
// arbitrary status-file URLs as an authority for public invitations.
export function shareProvider(origin){
 if(typeof origin!=='string'||origin.length>120||/[\s\\]/.test(origin))return null;
 const matched=/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(trycloudflare\.com|free\.pinggy\.net|run\.pinggy-free\.link)$/.exec(origin);
 return !matched?null:matched[1]==='trycloudflare.com'?'cloudflare':'pinggy';
}
