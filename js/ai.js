/**
 * ai.js — the only place a model is consulted.
 *
 * A pilot is shown the board, the goal and the exact set of legal moves the engine
 * produced, and must reply with one of them. Each pilot gets its own model *and* its
 * own strategy persona, so the pilots do not play the same game. The reply is
 * validated in code; when it is missing, illegal, or the model call fails, a random
 * legal move is used. That fallback is deliberately weak: a connected model should
 * beat it, which is what makes the AI matter.
 */
(function (root) {
    const BASE_RULES = [
        "You pilot one bot in a grid game. You race other bots to the flag F.",
        "Moves: up, down, left, right. # is a wall (blocked), * is a mine (fatal), . is open.",
        "If two bots step into the same cell, both stay put, so avoid aiming at a bot you can see.",
        "Reply with ONE JSON object and nothing else:",
        '{"move": "up|down|left|right", "reason": "one short sentence"}',
        "Pick only from the list of legal moves you are given.",
    ].join("\n");

    const PERSONAS = {
        maverick:
            "You are Maverick: aggressive and impatient. Take the shortest route to the flag even if it skirts a mine. Never backtrack.",
        cautious:
            "You are Cautious: safety first. Never step onto a cell next to a visible mine if a longer safe route exists. Prefer open cells and avoid other bots.",
        bolt:
            "You are Bolt: a sprinter. Move straight toward the flag every turn and ignore the other bots; speed beats caution.",
        nova:
            "You are Nova: strategic. Read the other bots' positions and pick the move that advances you while avoiding head-on collisions. Block a rival only when it also advances you.",
    };

    function systemPrompt(persona) {
        const extra = PERSONAS[persona] || PERSONAS.maverick;
        return BASE_RULES + "\n\n" + extra;
    }

    function userPrompt(state, botId, legal) {
        const bot = state.bots.find((b) => b.id === botId);
        return [
            "Board:",
            Engine.describe(state, botId),
            "",
            "You are P at (" + bot.x + "," + bot.y + "). Flag F at (" + state.flag.x + "," + state.flag.y + ").",
            "Legal moves: " + legal.join(", "),
            "Your step count so far: " + bot.steps + ".",
        ].join("\n");
    }

    /** Manhattan-distance heuristic that also dodges visible mines (kept for tests). */
    function heuristic(state, botId, legal) {
        const bot = state.bots.find((b) => b.id === botId);
        if (!legal.length) return { move: null, reason: "no legal move" };
        let best = legal[0];
        let bestScore = Infinity;
        for (const m of legal) {
            const [dx, dy] = Engine.DIRS[m];
            const nx = bot.x + dx;
            const ny = bot.y + dy;
            const minePenalty = state.mines.has(nx + "," + ny) ? 1000 : 0;
            const occupied = Engine.aliveBots(state).some((o) => o.id !== bot.id && o.x === nx && o.y === ny);
            const dist = Math.abs(nx - state.flag.x) + Math.abs(ny - state.flag.y);
            const score = dist + minePenalty + (occupied ? 500 : 0);
            if (score < bestScore) {
                bestScore = score;
                best = m;
            }
        }
        return { move: best, reason: "heuristic: shortest safe path to the flag" };
    }

    /** Intentionally weak fallback: a random legal move. A model should beat it. */
    function randomLegal(legal) {
        if (!legal.length) return { move: null, reason: "no legal move" };
        const move = legal[Math.floor(Math.random() * legal.length)];
        return { move, reason: "fallback: random legal move (no model reply)" };
    }

    function parse(text, legal) {
        try {
            const obj = JSON.parse(root.PolliClient.extractJson(text));
            const mv = String(obj.move || "").trim().toLowerCase();
            if (legal.includes(mv)) return { move: mv, reason: String(obj.reason || "").slice(0, 140) };
        } catch (_err) {
            /* fall through to the weak fallback */
        }
        return null;
    }

    async function chooseMove(state, botId, legal, opts) {
        if (root.PolliClient && opts && opts.apiKey) {
            try {
                const reply = await root.PolliClient.chatCompletion(
                    [
                        { role: "system", content: systemPrompt(opts.persona) },
                        { role: "user", content: userPrompt(state, botId, legal) },
                    ],
                    { apiKey: opts.apiKey, model: opts.model, maxTokens: 300, reasoningEffort: "none" },
                );
                const picked = parse(reply, legal);
                if (picked) return picked;
            } catch (_err) {
                /* network/model failure -> weak fallback */
            }
        }
        return randomLegal(legal);
    }

    root.Ai = { PERSONAS, systemPrompt, userPrompt, heuristic, randomLegal, parse, chooseMove };
})(typeof self !== "undefined" ? self : globalThis);
