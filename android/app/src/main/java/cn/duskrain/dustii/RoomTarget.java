package cn.duskrain.dustii;

import java.net.URI;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/** Accept a lobby invitation, never an arbitrary deep link or socket endpoint. */
final class RoomTarget {
    static final String HOME = "https://cs2.duskrain.cn/";
    private static final Pattern HOST = Pattern.compile("(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}");
    private static final Set<String> MAPS = new HashSet<>(Arrays.asList("de_dust2","de_mirage","de_inferno",
            "de_nuke","de_ancient","de_anubis","de_cache","de_train","de_vertigo"));
    private static final Set<String> FIELDS = new HashSet<>(Arrays.asList("room","map","mode","join","matchMode"));
    final String url, host, room;
    private RoomTarget(String url, String host, String room) {
        this.url=url; this.host=host; this.room=room;
    }
    // Only a debug launcher can use the emulator's forwarded loopback port.
    // ACTION_SEND / ACTION_VIEW extras must never select the native bridge origin.
    static String debugOrigin(boolean debug, boolean launcher, int buildPort, String requested) {
        if (!debug || !launcher) return null;
        if (buildPort>0 && buildPort<=65535) return "http://127.0.0.1:"+buildPort+"/";
        if (requested==null || !requested.matches("http://127\\.0\\.0\\.1:[1-9][0-9]{0,4}/")) return null;
        return URI.create(requested).getPort()<=65535?requested:null;
    }

    // Only explicit text shares may propose another host. A link must stand
    // alone, carry a room and pass the same checks as a pasted invitation.
    static RoomTarget fromSharedText(CharSequence text) {
        if (text == null || text.length() > 540) return null;
        RoomTarget t = parse(text.toString().trim(), false);
        return t != null && t.room != null ? t : null;
    }
    boolean usesAppMedia(){
        return room!=null && host.matches("[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.(?:trycloudflare\\.com|free\\.pinggy\\.net|run\\.pinggy-free\\.link)");
    }
    static RoomTarget parse(String value, boolean firstPartyOnly) {
        if (value==null || value.length()>512 || !value.startsWith("https://") ||
                !value.matches("[!-~]+") || value.contains("%") || value.contains("\\") || value.contains("@"))return null;
        try {
            URI uri=new URI(value);
            String domain=uri.getHost();
            if(domain==null || domain.length()>253 || uri.getRawFragment()!=null || uri.getRawUserInfo()!=null ||
                    !("".equals(uri.getPath()) || "/".equals(uri.getPath())))return null;
            domain=domain.toLowerCase(Locale.ROOT);
            if(!HOST.matcher(domain).matches() || domain.endsWith(".local") || domain.endsWith(".localhost"))return null;
            int port=uri.getPort();
            if(port==0 || port>65535 || !uri.getRawAuthority().matches("[a-zA-Z0-9.-]+(?::[0-9]{1,5})?"))return null;
            String host=domain+((port<0 || port==443)?"":":"+port);
            if(firstPartyOnly && !"cs2.duskrain.cn".equals(host))return null;
            Map<String,String> params=new HashMap<>();
            if(uri.getRawQuery()!=null)for(String arg:uri.getRawQuery().split("&",-1)){
                String[] pair=arg.split("=",2);
                if(pair.length!=2 || !FIELDS.contains(pair[0]) || params.put(pair[0],pair[1])!=null)return null;
            }
            String room=params.get("room"),map=params.get("map"),mode=params.get("mode"),match=params.get("matchMode");
            if(room!=null){
                room=room.toUpperCase(Locale.ROOT);
                if(!room.matches("[A-Z0-9]{4,12}"))return null;
            }
            if(map!=null&&!MAPS.contains(map) || mode!=null&&!mode.matches("performance|quality") ||
                    match!=null&&!match.matches("defuse|deathmatch") ||
                    params.containsKey("join")&&(!"1".equals(params.get("join"))||room==null))return null;
            StringBuilder query=new StringBuilder();
            if(map!=null)query.append("&map=").append(map);
            if(mode!=null)query.append("&mode=").append(mode);
            if(room!=null){
                query.append("&room=").append(room);
                if(map!=null&&match!=null)query.append("&join=1");
                if(match!=null)query.append("&matchMode=").append(match);
            }
            return new RoomTarget("https://"+host+"/"+(query.length()>0?"?"+query.substring(1):""),host,room);
        } catch(Exception ignored){return null;}
    }
}
