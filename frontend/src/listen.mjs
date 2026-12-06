// Listen links: which service a link is, and how tall its official player is (server builds the player URL).
const SITES=[[/(^|\.)(youtube\.com|youtu\.be)$/,'YouTube'],[/(^|\.)bandcamp\.com$/,'Bandcamp'],[/^music\.apple\.com$/,'Apple Music'],[/^open\.spotify\.com$/,'Spotify'],[/(^|\.)soundcloud\.com$/,'SoundCloud']];
export function listenSite(url){
  try{const u=new URL(url);if(u.protocol!=='https:')return '';const host=u.hostname.toLowerCase();return (SITES.find(([re])=>re.test(host))||[,'the original site'])[1];}
  catch{return '';}
}
const PLAYERS=[['https://www.youtube-nocookie.com/',0],['https://bandcamp.com/',120],['https://embed.music.apple.com/',175],['https://open.spotify.com/',152],['https://w.soundcloud.com/',166]];
// null: not an allowed player. 0: 16:9 video.
export function playerHeight(embed){const hit=PLAYERS.find(([origin])=>String(embed||'').startsWith(origin));return hit?hit[1]:null;}
