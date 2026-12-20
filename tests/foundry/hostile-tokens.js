// Hostile tokens block Wayfinder's paths — a foundry-testbench scenario (body of an async function, run in the client
// of a GM). It builds its own scenes, actors and tokens, checks the paths Token#findMovementPath finds, and removes
// everything it made. Run from the fork after `pnpm run package`:
//   foundry-testbench run pl-pf2e-wardens tests/foundry/hostile-tokens.js --fresh

const GRID = 100;
const results = {};
const failures = [];
const created = { scenes: [], actors: [] };
const settings = Object.fromEntries(
    ["enablePathfinding", "blockHostileTokens", "fogExploration"].map((key) => [key, game.settings.get("wayfinder", key)])
);
const originalActive = game.scenes.active;
const originalViewed = game.scenes.viewed;

// Only a changed value is written, so that a run leaves no setting behind that the world did not have
async function setSetting(key, value) {
    if (game.settings.get("wayfinder", key) !== value) await game.settings.set("wayfinder", key, value);
}

async function waitFor(condition, label, timeout = 10000) {
    const start = performance.now();
    while (!condition()) {
        if (performance.now() - start > timeout) throw new Error(`Timed out waiting for ${label}`);
        await new Promise((resolve) => setTimeout(resolve, 25));
    }
}

async function showScene(scene, { activate = false } = {}) {
    if (activate) await scene.activate();
    else await scene.view();
    await waitFor(() => canvas.ready && canvas.scene?.id === scene.id && canvas.wayfinder, `canvas of ${scene.name}`);
}

async function createActor(name, { alliance, size = "med", hp = 20 }) {
    const actor = await Actor.create({
        name,
        type: "npc",
        system: {
            details: { alliance },
            attributes: { hp: { value: hp, max: 20 } },
            traits: { size: { value: size } }
        }
    });
    created.actors.push(actor);
    return actor;
}

// Position of the token when its top-left grid space (square) or anchor space (hex) is {i: row, j: column}
function at(token, i, j) {
    const { x, y } = token.document._gridOffsetToPosition({ i, j, k: 0 });
    return { x: Math.round(x), y: Math.round(y) };
}

async function placeToken(actor, i, j, extra = {}) {
    const size = actor.system.traits.size.value === "lg" ? 2 : 1;
    const data = (await actor.getTokenDocument({ ...canvas.grid.getTopLeftPoint({ i, j }), width: size, height: size, ...extra })).toObject();
    const [document] = await canvas.scene.createEmbeddedDocuments("Token", [data]);
    await waitFor(() => canvas.tokens.get(document.id), `token ${actor.name}`);
    const token = canvas.tokens.get(document.id);
    const position = at(token, i, j);
    if (position.x !== document.x || position.y !== document.y) await document.update(position, { animate: false });
    return token;
}

async function findPath(token, waypoints) {
    const job = token.findMovementPath(waypoints, {});
    if (job.result !== undefined) throw new Error("Wayfinder did not handle the search (Foundry's own pathfinder ran)");
    return await job.promise;
}

// Every grid space the token occupies along the path, at each grid step between consecutive waypoints
function occupiedAlong(token, path) {
    const document = token.document;
    const spaces = new Set();
    for (let n = 0; n + 1 < path.length; n++) {
        const from = document._positionToGridOffset(path[n]);
        const to = document._positionToGridOffset(path[n + 1]);
        for (const offset of canvas.grid.getDirectPath([from, to])) {
            const position = document._gridOffsetToPosition(offset);
            for (const { i, j } of document.getOccupiedGridSpaceOffsets(position)) spaces.add(`${i}.${j}`);
        }
    }
    return spaces;
}

function spacesOf(token) {
    return token.document.getOccupiedGridSpaceOffsets().map(({ i, j }) => `${i}.${j}`);
}

function summarize(path) {
    return path?.map(({ x, y }) => `${x},${y}`);
}

function check(name, path, expectation) {
    const problems = expectation(path) ?? [];
    results[name] = { ok: problems.length === 0, path: summarize(path), problems };
    if (problems.length) failures.push(name);
}

const reaches = (goal) => (path) => (path?.at(-1)?.x === goal.x && path?.at(-1)?.y === goal.y ? [] : [`does not reach ${goal.x},${goal.y}`]);
const straight = (goal) => (path) => [...reaches(goal)(path), ...(path?.length === 2 ? [] : [`${path?.length} waypoints, expected 2`])];
const avoids = (token, blockers, goal) => (path) => {
    const problems = [...reaches(goal)(path)];
    if (path?.length <= 2) problems.push("straight path");
    const along = occupiedAlong(token, path ?? []);
    for (const blocker of blockers) {
        const hit = spacesOf(blocker).filter((space) => along.has(space));
        if (hit.length) problems.push(`passes through ${blocker.name} at ${hit.join(" ")}`);
    }
    return problems;
};
const unreachable = (start) => (path) =>
    path?.length === 1 && path[0].x === start.x && path[0].y === start.y ? [] : [`expected only the start, got ${path?.length} waypoints`];

// Keybindings do not fire while a form element has focus (module popups after login grab it); dragging a token
// leaves the focus on the canvas
function pressKey(type) {
    if (game.keyboard.hasFocus) document.activeElement.blur();
    window.dispatchEvent(new KeyboardEvent(type, { code: "KeyV", key: "v", bubbles: true }));
}

try {
    await setSetting("enablePathfinding", true);
    await setSetting("blockHostileTokens", true);
    await setSetting("fogExploration", true);

    const hero = await createActor("Wayfinder Hero", { alliance: "party" });
    const largeHero = await createActor("Wayfinder Large Hero", { alliance: "party", size: "lg" });
    const ally = await createActor("Wayfinder Ally", { alliance: "party" });
    const enemy = await createActor("Wayfinder Enemy", { alliance: "opposition" });
    const largeEnemy = await createActor("Wayfinder Large Enemy", { alliance: "opposition", size: "lg" });
    const deadEnemy = await createActor("Wayfinder Dead Enemy", { alliance: "opposition", hp: 0 });
    results.deadEnemyIsDead = deadEnemy.isDead;
    if (!deadEnemy.isDead) failures.push("deadEnemyIsDead");

    // ---- Square grid: 24 × 16 spaces, a dead-end corridor along row 10 from column 14 to 20 ----
    const square = await Scene.create({
        name: "Wayfinder Hostile Tokens (square)",
        width: 24 * GRID,
        height: 16 * GRID,
        padding: 0,
        grid: { type: CONST.GRID_TYPES.SQUARE, size: GRID, distance: 5, units: "ft" },
        tokenVision: false,
        fog: { mode: CONST.FOG_EXPLORATION_MODES.DISABLED },
        environment: { globalLight: { enabled: true } },
        walls: [
            { c: [1400, 1000, 2100, 1000] },
            { c: [1400, 1100, 2100, 1100] },
            { c: [2100, 1000, 2100, 1100] }
        ]
    });
    created.scenes.push(square);
    // Active, so that Wayfinder hears about walls created later (its wall hooks follow the active scene)
    await showScene(square, { activate: true });

    const mover = await placeToken(hero, 2, 1);
    const largeMover = await placeToken(largeHero, 5, 1);
    const blocker = await placeToken(enemy, 2, 5);
    const friend = await placeToken(ally, 8, 5);
    const corpse = await placeToken(deadEnemy, 13, 5);
    const lowBlocker = await placeToken(enemy, 6, 7);
    const plug = await placeToken(enemy, 10, 15);
    const p = (i, j) => at(mover, i, j);

    // Enemy in the way: the path goes around it
    check("enemyAround", await findPath(mover, [p(2, 1), p(2, 9)]), avoids(mover, [blocker], p(2, 9)));

    // Ally in the way: the path goes through
    check("allyThrough", await findPath(mover, [p(8, 1), p(8, 9)]), straight(p(8, 9)));

    // Dead enemy (0 HP): the path goes through
    check("deadEnemyThrough", await findPath(mover, [p(13, 1), p(13, 9)]), straight(p(13, 9)));

    // Large mover: its whole 2×2 shape keeps out of an enemy that a Medium mover on its top row would not touch
    const lp = (i, j) => at(largeMover, i, j);
    check("largeAround", await findPath(largeMover, [lp(5, 1), lp(5, 12)]), avoids(largeMover, [lowBlocker], lp(5, 12)));
    check("mediumBesideLargeCase", await findPath(mover, [p(5, 1), p(5, 12)]), straight(p(5, 12)));

    // A Large mover that starts on top of an enemy can still move out through its space
    check("startOnEnemy", await findPath(largeMover, [lp(1, 4), lp(5, 4)]), straight(lp(5, 4)));

    // Enemy fully closing the corridor: the same result as a wall closing it — only the start, goal unreachable
    const corridorStart = p(10, 10);
    const corridorGoal = p(10, 19);
    const byEnemy = await findPath(mover, [corridorStart, corridorGoal]);
    check("corridorClosedByEnemy", byEnemy, unreachable(corridorStart));
    await plug.document.delete();
    const [wall] = await canvas.scene.createEmbeddedDocuments("Wall", [{ c: [1600, 1000, 1600, 1100] }]);
    const byWall = await findPath(mover, [corridorStart, corridorGoal]);
    check("corridorClosedByWall", byWall, unreachable(corridorStart));
    results.corridorSameAsWall = JSON.stringify(summarize(byEnemy)) === JSON.stringify(summarize(byWall));
    if (!results.corridorSameAsWall) failures.push("corridorSameAsWall");
    await wall.delete();
    check("corridorOpen", await findPath(mover, [corridorStart, corridorGoal]), reaches(corridorGoal));

    // Goal on an enemy: unreachable; with an explicit waypoint before it, the path stops at that waypoint
    check("goalOnEnemy", await findPath(mover, [p(2, 1), p(2, 5)]), unreachable(p(2, 1)));
    check(
        "goalOnEnemyAfterWaypoint",
        await findPath(mover, [p(2, 1), { ...p(4, 3), explicit: true, checkpoint: true }, p(2, 5)]),
        reaches(p(4, 3))
    );

    // Setting off: straight through the enemy
    await setSetting("blockHostileTokens", false);
    check("settingOff", await findPath(mover, [p(2, 1), p(2, 9)]), straight(p(2, 9)));
    await setSetting("blockHostileTokens", true);

    // Ignore key held: straight through the enemy; pressing and releasing it asks Foundry for a new path at once
    let recalculations = 0;
    const recalculate = canvas.tokens.recalculatePlannedMovementPaths;
    canvas.tokens.recalculatePlannedMovementPaths = function () {
        recalculations++;
        return recalculate.call(this);
    };
    try {
        pressKey("keydown");
        check("ignoreKeyHeld", await findPath(mover, [p(2, 1), p(2, 9)]), straight(p(2, 9)));
        pressKey("keyup");
        check("ignoreKeyReleased", await findPath(mover, [p(2, 1), p(2, 9)]), avoids(mover, [blocker], p(2, 9)));
    } finally {
        delete canvas.tokens.recalculatePlannedMovementPaths;
        if (game.keyboard.downKeys.has("KeyV")) pressKey("keyup");
    }
    results.ignoreKeyRecalculations = recalculations;
    if (recalculations !== 2) failures.push("ignoreKeyRecalculations");

    // Unconscious enemy (prone): passable when it is not larger than the mover (Player Core p. 422)
    const sleeper = await placeToken(enemy, 9, 5);
    const largeSleeper = await placeToken(largeEnemy, 11, 5);
    for (const token of [sleeper, largeSleeper]) {
        await token.actor.increaseCondition("unconscious");
        await waitFor(() => token.actor.hasCondition("unconscious"), `${token.name} unconscious`);
    }
    results.unconsciousNotDead = [sleeper, largeSleeper].map((token) => !token.actor.isDead);
    if (results.unconsciousNotDead.includes(false)) failures.push("unconsciousNotDead");
    check("unconsciousSameSizeThrough", await findPath(mover, [p(9, 1), p(9, 9)]), straight(p(9, 9)));
    check("unconsciousLargerAround", await findPath(mover, [p(11, 1), p(11, 9)]), avoids(mover, [largeSleeper], p(11, 9)));
    check("unconsciousLargeVsLargeThrough", await findPath(largeMover, [lp(11, 1), lp(11, 9)]), straight(lp(11, 9)));

    // ---- Hex grid (odd rows offset): a Large enemy and a Large mover ----
    const hex = await Scene.create({
        name: "Wayfinder Hostile Tokens (hex)",
        width: 20 * GRID,
        height: 14 * GRID,
        padding: 0,
        grid: { type: CONST.GRID_TYPES.HEXODDR, size: GRID, distance: 5, units: "ft" },
        tokenVision: false,
        fog: { mode: CONST.FOG_EXPLORATION_MODES.DISABLED },
        environment: { globalLight: { enabled: true } }
    });
    created.scenes.push(hex);
    await showScene(hex);
    const hexMover = await placeToken(hero, 3, 1);
    const hexLargeMover = await placeToken(largeHero, 8, 1);
    const hexBlocker = await placeToken(largeEnemy, 3, 7);
    const hp = (i, j) => at(hexMover, i, j);
    const hlp = (i, j) => at(hexLargeMover, i, j);
    // A space of the Large mover's shape off its anchor row, where a Medium mover on that row would pass
    const offRow = hexLargeMover.document.getOccupiedGridSpaceOffsets(hlp(8, 8)).find(({ i }) => i !== 8);
    const hexSmallBlocker = await placeToken(enemy, offRow.i, offRow.j);
    results.hexLargeEnemySpaces = spacesOf(hexBlocker);
    results.hexLargeMoverSpaces = spacesOf(hexLargeMover);
    check("hexEnemyAround", await findPath(hexMover, [hp(3, 1), hp(3, 14)]), avoids(hexMover, [hexBlocker], hp(3, 14)));
    check(
        "hexLargeAround",
        await findPath(hexLargeMover, [hlp(8, 1), hlp(8, 15)]),
        avoids(hexLargeMover, [hexSmallBlocker], hlp(8, 15))
    );
    check("hexMediumOnAnchorRow", await findPath(hexMover, [hp(8, 1), hp(8, 15)]), straight(hp(8, 15)));
    await hexBlocker.actor.update({ "system.details.alliance": "party" });
    await waitFor(() => hexBlocker.actor.alliance === "party", "Large enemy turned ally");
    check("hexAllyThrough", await findPath(hexMover, [hp(3, 1), hp(3, 14)]), straight(hp(3, 14)));

    // ---- Vision: an enemy the user cannot see does not block ----
    const sight = await Scene.create({
        name: "Wayfinder Hostile Tokens (vision)",
        width: 14 * GRID,
        height: 6 * GRID,
        padding: 0,
        grid: { type: CONST.GRID_TYPES.SQUARE, size: GRID, distance: 5, units: "ft" },
        tokenVision: true,
        fog: { mode: CONST.FOG_EXPLORATION_MODES.DISABLED },
        environment: { globalLight: { enabled: true } },
        // Blocks sight, not movement
        walls: [{ c: [400, 0, 400, 600], move: CONST.WALL_MOVEMENT_TYPES.NONE }]
    });
    created.scenes.push(sight);
    await showScene(sight);
    const watcher = await placeToken(hero, 2, 1, { sight: { enabled: true, range: 100 } });
    const lurker = await placeToken(enemy, 2, 6);
    watcher.control({ releaseOthers: true });
    await waitFor(() => watcher.vision?.active && !lurker.visible, "the lurker hidden behind the curtain");
    const wp = (i, j) => at(watcher, i, j);
    check("unseenEnemyThrough", await findPath(watcher, [wp(2, 1), wp(2, 11)]), straight(wp(2, 11)));
    await canvas.scene.deleteEmbeddedDocuments("Wall", canvas.scene.walls.map((wall) => wall.id));
    await waitFor(() => lurker.visible, "the lurker seen once the curtain is gone");
    check("seenEnemyAround", await findPath(watcher, [wp(2, 1), wp(2, 11)]), avoids(watcher, [lurker], wp(2, 11)));
    watcher.release();
} finally {
    for (const [key, value] of Object.entries(settings)) await setSetting(key, value);
    if (originalActive) await originalActive.activate();
    if (originalViewed && originalViewed !== originalActive) await originalViewed.view();
    for (const scene of created.scenes) await scene.delete();
    for (const actor of created.actors) await actor.delete();
}

if (failures.length) throw new Error(`Failed: ${failures.join(", ")}\n${JSON.stringify(results, null, 1)}`);
return results;
