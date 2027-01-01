package com.studioxos.mobile.beta;

import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.Set;

final class StudioPolicy {
    static final String ORIGIN = "https://studioxos.com";
    static final String LOGIN = ORIGIN + "/studio-os/login";

    static String start(String action) {
        if ("com.studioxos.SHOOT".equals(action)) return ORIGIN + "/admin/shoot-day";
        if ("com.studioxos.TASKS".equals(action)) return ORIGIN + "/admin/post-production";
        if ("com.studioxos.CHAT".equals(action)) return ORIGIN + "/admin/team-chat";
        return LOGIN;
    }

    static boolean trusted(String address) {
        if (address == null || address.length() > 8192) return false;
        try {
            URI u = URI.create(address);
            return "https".equalsIgnoreCase(u.getScheme()) &&
                ("studioxos.com".equalsIgnoreCase(u.getRawAuthority()) ||
                 "studioxos.com:443".equalsIgnoreCase(u.getRawAuthority()));
        } catch (IllegalArgumentException e) { return false; }
    }

    private static final Set<String> PRIVATE = Set.of("token","auth","authorization",
        "access_token","refresh_token","id_token","session","password","code","state");

    static boolean external(String address) {
        if (address == null || address.length() > 2048) return false;
        try {
            URI u = URI.create(address);
            if (!"https".equalsIgnoreCase(u.getScheme()) || u.getHost() == null ||
                    u.getUserInfo() != null || (u.getPort()!=-1 && u.getPort()!=443)) return false;
            for (String section : new String[]{u.getRawQuery(), u.getRawFragment()}) {
                if (section == null) continue;
                for (String field : section.split("[&?;]")) {
                    String key = URLDecoder.decode(field.split("=",2)[0], StandardCharsets.UTF_8.name());
                    if (PRIVATE.contains(key.toLowerCase(Locale.ROOT))) return false;
                }
            }
            return true;
        } catch (Exception ignored) { return false; }
    }

    static String filename(String raw) {
        String safe = raw.replaceAll("[^\\p{L}\\p{N}._ ()-]", "_").replaceFirst("^[ .]+","").trim();
        return safe.isEmpty() || safe.length()>127 ? "Studio-X-OS-file" : safe;
    }
}
