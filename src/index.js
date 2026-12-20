import { CancellationToken, Wayfinder } from "../pkg/wayfinder_wasm";

Hooks.once("init", () => {
    game.settings.register("wayfinder", "enablePathfinding", {
        name: "enablePathfinding",
        scope: "user",
        config: false,
        type: Boolean,
        default: false
    });

    game.settings.register("wayfinder", "fogExploration", {
        name: "wayfinder.settings.fogExploration.name",
        hint: "wayfinder.settings.fogExploration.hint",
        scope: "world",
        config: true,
        type: Boolean,
        default: true
    });

    game.settings.register("wayfinder", "blockHostileTokens", {
        name: "wayfinder.settings.blockHostileTokens.name",
        hint: "wayfinder.settings.blockHostileTokens.hint",
        scope: "world",
        config: true,
        type: Boolean,
        default: true
    });

    game.keybindings.register("wayfinder", "ignoreHostileTokens", {
        name: "wayfinder.keybindings.ignoreHostileTokens.name",
        hint: "wayfinder.keybindings.ignoreHostileTokens.hint",
        editable: [{ key: "KeyV" }],
        reservedModifiers: ["Shift"],
        onDown: recalculatePlannedMovementPaths,
        onUp: recalculatePlannedMovementPaths
    });
});

/**
 * Find the path of the token dragged right now again, so that pressing or releasing a key takes effect immediately.
 */
function recalculatePlannedMovementPaths() {
    if (canvas.ready) canvas.tokens.recalculatePlannedMovementPaths();
    return false;
}

/**
 * Is the key that lets the path go through hostile tokens held down?
 */
function isIgnoreHostileTokensActive() {
    return game.keybindings.get("wayfinder", "ignoreHostileTokens").some(({ key }) => game.keyboard.downKeys.has(key));
}

/**
 * Are the two tokens enemies? Systems that know alliances decide (PF2e: `Actor#isEnemyOf`, between creatures only, so
 * loot, hazards and vehicles never block); otherwise friendly and hostile tokens are enemies of each other.
 */
function areEnemies(tokenDocument, otherDocument) {
    const actor = tokenDocument.actor;
    const otherActor = otherDocument.actor;
    if (typeof actor?.isEnemyOf === "function" && otherActor) {
        if (typeof actor.isOfType === "function" && !(actor.isOfType("creature") && otherActor.isOfType("creature"))) {
            return false;
        }
        return actor.isEnemyOf(otherActor);
    }

    const { FRIENDLY, HOSTILE } = CONST.TOKEN_DISPOSITIONS;
    const dispositions = [tokenDocument.disposition, otherDocument.disposition];
    return dispositions.includes(FRIENDLY) && dispositions.includes(HOSTILE);
}

/**
 * Is the token defeated, e.g. a corpse left on the map? PF2e's `Actor#isDead` covers the dead status and 0 HP without
 * dying or unconscious; elsewhere the defeated combatant or the defeated status does.
 */
function isDefeated(tokenDocument) {
    const actor = tokenDocument.actor;
    if (actor?.isDead) return true;
    if (tokenDocument.combatant?.isDefeated) return true;
    return !!actor?.statuses?.has(CONFIG.specialStatusEffects.DEFEATED);
}

/**
 * Is the token unconscious? PF2e's Unconscious condition, elsewhere the unconscious status.
 */
function isUnconscious(tokenDocument) {
    const actor = tokenDocument.actor;
    if (typeof actor?.hasCondition === "function") return actor.hasCondition("unconscious");
    return !!actor?.statuses?.has("unconscious");
}

/**
 * Is the token larger than the other? PF2e compares the creatures' sizes, elsewhere the tokens' dimensions decide.
 */
function isLarger(tokenDocument, otherDocument) {
    const size = tokenDocument.actor?.system?.traits?.size;
    const otherSize = otherDocument.actor?.system?.traits?.size;
    if (typeof size?.isLargerThan === "function" && otherSize) return size.isLargerThan(otherSize);
    return tokenDocument.width > otherDocument.width || tokenDocument.height > otherDocument.height;
}

/**
 * Can the moving token pass through the space of the enemy? A defeated enemy (a corpse left on the map) never blocks,
 * an unconscious one only when it is larger than the moving token: PF2e lets a creature share the space of a prone
 * creature that is unconscious or dead and its size or smaller (Player Core p. 422), and Unconscious knocks prone.
 */
function isPassable(tokenDocument, enemyDocument) {
    if (isDefeated(enemyDocument)) return true;
    return isUnconscious(enemyDocument) && !isLarger(enemyDocument, tokenDocument);
}

/**
 * Get the grid offsets the moving token may not enter: the spaces of the enemies on its level that the current user
 * can see and that the moving token cannot pass (see `isPassable`). The spaces the moving token occupies at the start
 * of its movement are left out, so that it can always leave them.
 * @param {TokenDocument} tokenDocument                The moving token
 * @param {Partial<TokenMovementWaypoint>} [origin]   The first waypoint of the movement
 * @returns {GridOffset3D[]}
 */
function getBlockedOffsets(tokenDocument, origin = {}) {
    if (!game.settings.get("wayfinder", "blockHostileTokens") || isIgnoreHostileTokensActive()) return [];

    const level = origin.level ?? tokenDocument.level;
    const blocked = new Map();
    for (const token of canvas.tokens.placeables) {
        const blocker = token.document;
        if (blocker.id === tokenDocument.id || blocker.level !== level || !token.visible) continue;
        if (!areEnemies(tokenDocument, blocker) || isPassable(tokenDocument, blocker)) continue;
        for (const offset of blocker.getOccupiedGridSpaceOffsets()) blocked.set(`${offset.i}.${offset.j}.${offset.k}`, offset);
    }

    if (blocked.size) {
        for (const { i, j, k } of tokenDocument.getOccupiedGridSpaceOffsets(origin)) blocked.delete(`${i}.${j}.${k}`);
    }
    return Array.from(blocked.values());
}

Hooks.once("ready", () => {
    libWrapper.register("wayfinder", "CONFIG.Token.objectClass.prototype.findMovementPath", function (wrapped, waypoints, options) {
        if (game.settings.get("wayfinder", "enablePathfinding")) {
            if (
                canvas.wayfinder &&
                canvas.scene &&
                !canvas.grid.isGridless &&
                !options?.constrainOptions?.ignoreWalls &&
                !options?.constrainOptions?.ignoreCost
            ) {
                let movementHistory = Array.isArray(options?.constrainOptions?.history)
                    ? options.constrainOptions.history
                    : options?.constrainOptions?.history
                      ? this.document.movementHistory
                      : [];

                let token = new CancellationToken();

                return {
                    result: undefined,
                    promise: canvas.wayfinder.findMovementPath(
                        token,
                        this.document,
                        waypoints,
                        game.settings.get("wayfinder", "fogExploration")
                            ? this.document.sight.enabled && canvas.fog.tokenVision && canvas.fog.fogExploration
                            : false,
                        this.document.measureMovementPath(movementHistory),
                        getBlockedOffsets(this.document, waypoints[0])
                    ),
                    cancel: () => {
                        token.cancel();
                    }
                };
            }
        }

        return wrapped(waypoints, options);
    });

    canvas.fog.addEventListener("explored", function () {
        canvas.wayfinder?.updateFog();
    });
});

Hooks.on("getSceneControlButtons", (controls) => {
    controls.tokens.tools.pathfinding = {
        name: "pathfinding",
        order: 3,
        title: "wayfinder.controls.pathfinding.title",
        icon: "fa-duotone fa-solid fa-compass",
        toggle: true,
        active: game.settings.get("wayfinder", "enablePathfinding"),
        toolclip: {
            src: "modules/wayfinder/toolclips/pathfinding.webm",
            heading: "wayfinder.controls.pathfinding.title",
            items: foundry.applications.ui.SceneControls.buildToolclipItems([{ paragraph: "wayfinder.controls.pathfinding.paragraph" }])
        },
        onChange(_event, active) {
            if (active !== undefined) game.settings.set("wayfinder", "enablePathfinding", active);
        }
    };
});

Hooks.on("canvasReady", (canvas) => {
    if (canvas.scene) {
        canvas.wayfinder = new Wayfinder();
    }
});

Hooks.on("canvasTearDown", (canvas) => {
    canvas.wayfinder?.free();
    canvas.wayfinder = undefined;
});

Hooks.on("createRegion", (document) => {
    if (document.parent == game.scenes.current) {
        canvas.wayfinder?.addRegion(document);
    }
});

Hooks.on("deleteRegion", (document) => {
    if (document.parent == game.scenes.current) {
        canvas.wayfinder?.deleteRegion(document);
    }
});

Hooks.on("updateRegion", (document) => {
    if (document.parent == game.scenes.current) {
        canvas.wayfinder?.updateRegion(document);
    }
});

Hooks.on("createWall", (document) => {
    if (document.parent == game.scenes.current) {
        canvas.wayfinder?.addWall(document);
    }
});

Hooks.on("deleteWall", (document) => {
    if (document.parent == game.scenes.current) {
        canvas.wayfinder?.deleteWall(document);
    }
});

Hooks.on("updateWall", (document) => {
    if (document.parent == game.scenes.current) {
        canvas.wayfinder?.updateWall(document);
    }
});
