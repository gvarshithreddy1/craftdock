package com.craftdock.gemini;

import com.mojang.brigadier.CommandDispatcher;
import com.mojang.brigadier.arguments.StringArgumentType;
import com.mojang.brigadier.builder.LiteralArgumentBuilder;
import com.mojang.brigadier.builder.RequiredArgumentBuilder;
import com.mojang.brigadier.context.CommandContext;
import net.fabricmc.api.DedicatedServerModInitializer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.lang.reflect.InvocationHandler;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;

/**
 * Version-agnostic, server-side-only Fabric mod that registers `/gemini <prompt>`
 * and `/gemini clear` using unobfuscated Brigadier + reflection over Fabric Command API v2.
 *
 * Zero obfuscated Minecraft symbols are referenced in bytecode so one JAR works across
 * Fabric 1.19, 1.20, 1.21.x, and 26.x without client installation.
 */
public final class CraftDockGeminiMod implements DedicatedServerModInitializer {
    private static final Logger LOGGER = LoggerFactory.getLogger("CraftDockGemini");

    @Override
    public void onInitializeServer() {
        try {
            registerViaCommandApi("net.fabricmc.fabric.api.command.v2.CommandRegistrationCallback");
            LOGGER.info("[CraftDockGemini] Registered /gemini command via Fabric Command API v2");
        } catch (Throwable v2Err) {
            try {
                registerViaCommandApi("net.fabricmc.fabric.api.command.v1.CommandRegistrationCallback");
                LOGGER.info("[CraftDockGemini] Registered /gemini command via Fabric Command API v1");
            } catch (Throwable v1Err) {
                LOGGER.warn(
                    "[CraftDockGemini] Fabric Command API not found (install Fabric API or AutoModpack for /gemini slash command; !gemini chat trigger still works): {}",
                    v2Err.toString()
                );
            }
        }
    }

    private void registerViaCommandApi(String callbackClassName) throws Exception {
        Class<?> callbackClass = Class.forName(callbackClassName);
        Object event = callbackClass.getField("EVENT").get(null);

        InvocationHandler handler = (proxy, method, args) -> {
            if (args != null && args.length > 0 && args[0] instanceof CommandDispatcher<?>) {
                @SuppressWarnings("unchecked")
                CommandDispatcher<Object> dispatcher = (CommandDispatcher<Object>) args[0];
                registerGeminiCommand(dispatcher);
            }
            return null;
        };

        Object proxy = Proxy.newProxyInstance(
            callbackClass.getClassLoader(),
            new Class<?>[] { callbackClass },
            handler
        );

        Method registerMethod = event.getClass().getMethod("register", Object.class);
        registerMethod.invoke(event, proxy);
    }

    private void registerGeminiCommand(CommandDispatcher<Object> dispatcher) {
        LiteralArgumentBuilder<Object> root = LiteralArgumentBuilder.literal("gemini")
            .executes(ctx -> {
                String player = resolveSenderName(ctx);
                LOGGER.info("[CRAFTDOCK_GEMINI_REQ] player={} action=help", sanitizeName(player));
                return 1;
            })
            .then(
                LiteralArgumentBuilder.literal("clear").executes(ctx -> {
                    String player = resolveSenderName(ctx);
                    LOGGER.info("[CRAFTDOCK_GEMINI_REQ] player={} action=clear", sanitizeName(player));
                    return 1;
                })
            )
            .then(
                RequiredArgumentBuilder.<Object, String>argument("prompt", StringArgumentType.greedyString())
                    .executes(ctx -> {
                        String player = resolveSenderName(ctx);
                        String prompt = StringArgumentType.getString(ctx, "prompt");
                        String cleanPrompt = prompt == null ? "" : prompt.replace('\r', ' ').replace('\n', ' ').trim();
                        if (cleanPrompt.isEmpty()) {
                            LOGGER.info("[CRAFTDOCK_GEMINI_REQ] player={} action=help", sanitizeName(player));
                        } else {
                            LOGGER.info(
                                "[CRAFTDOCK_GEMINI_REQ] player={} action=ask prompt={}",
                                sanitizeName(player),
                                cleanPrompt
                            );
                        }
                        return 1;
                    })
            );

        dispatcher.register(root);
    }

    private static String resolveSenderName(CommandContext<Object> ctx) {
        Object source = ctx.getSource();
        if (source == null) return "Server";

        // Try Mojang (26.x / 1.21.x), Yarn, and Intermediary (1.19–1.21.11) getters via reflection
        String[] methodNames = new String[] { "getTextName", "getName", "method_9214" };
        for (String name : methodNames) {
            try {
                Method m = source.getClass().getMethod(name);
                Object result = m.invoke(source);
                if (result instanceof String s && !s.isBlank()) {
                    return s.trim();
                }
            } catch (Throwable ignored) {
                // try next candidate
            }
        }
        return "Server";
    }

    private static String sanitizeName(String raw) {
        if (raw == null || raw.isBlank()) return "Server";
        return raw.replaceAll("[^A-Za-z0-9_.-]", "_");
    }
}
