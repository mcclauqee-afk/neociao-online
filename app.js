import { firebaseConfig } from "./firebase-config.js";
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js";
import { getAuth, onAuthStateChanged, signInAnonymously } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";
import { getDatabase, get, onValue, ref, remove, runTransaction, set, update } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-database.js";

const COLORS = [
  { id: "red", name: "빨강", value: "#f46d75" },
  { id: "blue", name: "파랑", value: "#61a5ff" },
  { id: "green", name: "초록", value: "#62d68a" },
  { id: "yellow", name: "노랑", value: "#f6c85f" },
  { id: "purple", name: "보라", value: "#b18cff" }
];

const DICE_FACES = [1, 2, 3, 4, "X", "X"];
const RULES = Object.freeze({
  minPlayers: 2,
  maxPlayers: 5,
  piecesPerPlayer: 7,
  bridgeSpaces: 9,
  scoreSpaces: 10,
  finishPosition: 10
});

const $ = (selector) => document.querySelector(selector);

const dom = {
  connectionState: $("#connectionState"),
  setupScreen: $("#setupScreen"),
  lobbyScreen: $("#lobbyScreen"),
  gameScreen: $("#gameScreen"),
  playerNameInput: $("#playerNameInput"),
  colorSelect: $("#colorSelect"),
  roomCodeInput: $("#roomCodeInput"),
  createRoomBtn: $("#createRoomBtn"),
  joinRoomBtn: $("#joinRoomBtn"),
  copyRoomCodeBtn: $("#copyRoomCodeBtn"),
  copyRoomCodeBtn2: $("#copyRoomCodeBtn2"),
  leaveRoomBtn: $("#leaveRoomBtn"),
  startGameBtn: $("#startGameBtn"),
  hostNotice: $("#hostNotice"),
  lobbyPlayers: $("#lobbyPlayers"),
  phaseLabel: $("#phaseLabel"),
  turnTitle: $("#turnTitle"),
  eventLog: $("#eventLog"),
  bridge: $("#bridge"),
  scoreBoard: $("#scoreBoard"),
  controls: $("#controls"),
  playersPanel: $("#playersPanel"),
  toast: $("#toast")
};

const state = {
  app: null,
  db: null,
  auth: null,
  uid: null,
  roomCode: null,
  publicGame: null,
  secretDice: null,
  unsubPublic: null,
  unsubSecret: null,
  toastTimer: null,
  seenAnimationNonce: null,
  revealWorking: false,
  settleWorking: false
};

init();

async function init() {
  fillColorSelect();
  hydrateInputs();
  bindEvents();

  const roomFromUrl = new URLSearchParams(location.search).get("room");
  if (roomFromUrl) {
    dom.roomCodeInput.value = roomFromUrl.toUpperCase();
  }

  if (!hasFirebaseConfig()) {
    setConnection("bad", "Firebase 설정 필요");
    lockSetup("firebase-config.js에 Firebase 설정값을 넣어야 합니다.");
    return;
  }

  try {
    state.app = initializeApp(firebaseConfig);
    state.db = getDatabase(state.app);
    state.auth = getAuth(state.app);

    onAuthStateChanged(state.auth, (user) => {
      if (!user) return;
      state.uid = user.uid;
      setConnection("ok", "Firebase 연결됨");
      unlockSetup();
    });

    await signInAnonymously(state.auth);
  } catch (error) {
    console.error(error);
    setConnection("bad", "Firebase 연결 실패");
    lockSetup(`Firebase 연결에 실패했습니다: ${error.message}`);
  }
}

function hasFirebaseConfig() {
  return firebaseConfig && firebaseConfig.apiKey && !firebaseConfig.apiKey.includes("YOUR_") && firebaseConfig.databaseURL && !firebaseConfig.databaseURL.includes("YOUR_");
}

function setConnection(type, text) {
  dom.connectionState.className = `connection ${type || ""}`;
  dom.connectionState.textContent = text;
}

function lockSetup(message) {
  dom.createRoomBtn.disabled = true;
  dom.joinRoomBtn.disabled = true;
  showToast(message, 7000);
  dom.hostNotice.textContent = message;
}

function unlockSetup() {
  dom.createRoomBtn.disabled = false;
  dom.joinRoomBtn.disabled = false;
}

function fillColorSelect() {
  dom.colorSelect.innerHTML = COLORS.map((color) => `<option value="${color.id}">${color.name}</option>`).join("");
}

function hydrateInputs() {
  dom.playerNameInput.value = localStorage.getItem("lie-bridge-player-name") || "";
  const savedColor = localStorage.getItem("lie-bridge-player-color");
  if (savedColor) dom.colorSelect.value = savedColor;
}

function bindEvents() {
  dom.createRoomBtn.addEventListener("click", createRoom);
  dom.joinRoomBtn.addEventListener("click", () => joinRoom(dom.roomCodeInput.value.trim().toUpperCase()));
  dom.roomCodeInput.addEventListener("input", () => {
    dom.roomCodeInput.value = dom.roomCodeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
  });
  dom.copyRoomCodeBtn.addEventListener("click", copyRoomLink);
  dom.copyRoomCodeBtn2.addEventListener("click", copyRoomLink);
  dom.leaveRoomBtn.addEventListener("click", leaveRoom);
  dom.startGameBtn.addEventListener("click", startGame);
}

async function createRoom() {
  if (!ensureReady()) return;
  const name = getPlayerName();
  if (!name) return;

  let code = "";
  for (let i = 0; i < 12; i += 1) {
    code = generateRoomCode();
    const snapshot = await get(publicRef(code));
    if (!snapshot.exists()) break;
    code = "";
  }
  if (!code) {
    showToast("방 코드를 만들지 못했습니다. 다시 시도해 주세요.");
    return;
  }

  const now = Date.now();
  await set(publicRef(code), {
    version: 1,
    status: "waiting",
    phase: "lobby",
    hostUid: state.uid,
    createdAt: now,
    updatedAt: now,
    rules: RULES,
    players: {},
    lastEvent: "방이 만들어졌습니다. 친구를 초대해 주세요."
  });

  await joinRoom(code, true);
}

async function joinRoom(code, alreadyCreated = false) {
  if (!ensureReady()) return;
  if (!code) {
    showToast("방 코드를 입력해 주세요.");
    return;
  }

  const name = getPlayerName();
  if (!name) return;

  const colorId = dom.colorSelect.value;
  const gameSnap = await get(publicRef(code));
  if (!gameSnap.exists()) {
    showToast("존재하지 않는 방입니다.");
    return;
  }
  const game = gameSnap.val();
  const players = asPlayers(game.players);

  if (game.status !== "waiting" && !players[state.uid]) {
    showToast("이미 시작한 방에는 새로 입장할 수 없습니다.");
    return;
  }

  if (!players[state.uid] && Object.keys(players).length >= RULES.maxPlayers) {
    showToast("이 방은 이미 5명입니다.");
    return;
  }

  const taken = Object.values(players).some((player) => player.uid !== state.uid && player.color === colorId);
  if (taken) {
    showToast("이미 사용 중인 색상입니다. 다른 색을 골라 주세요.");
    return;
  }

  localStorage.setItem("lie-bridge-player-name", name);
  localStorage.setItem("lie-bridge-player-color", colorId);

  const now = Date.now();
  const existingPlayer = players[state.uid];
  const playerPatch = existingPlayer && game.status !== "waiting"
    ? { ...existingPlayer, name, connected: true }
    : {
        uid: state.uid,
        name,
        color: colorId,
        joinedAt: existingPlayer?.joinedAt || now,
        reservePieces: RULES.piecesPerPlayer - 1,
        activePiece: true,
        bridgePosition: 0,
        finishedScores: [],
        fallenCount: 0,
        connected: true
      };

  await update(publicRef(code), {
    [`players/${state.uid}`]: playerPatch,
    updatedAt: now,
    lastEvent: alreadyCreated ? `${name}님이 방을 만들었습니다.` : `${name}님이 입장했습니다.`
  });

  subscribeRoom(code);
  setUrlRoom(code);
}

function subscribeRoom(code) {
  if (state.unsubPublic) state.unsubPublic();
  if (state.unsubSecret) state.unsubSecret();
  state.roomCode = code;
  state.secretDice = null;
  state.seenAnimationNonce = null;
  state.revealWorking = false;
  state.settleWorking = false;

  state.unsubPublic = onValue(publicRef(code), (snapshot) => {
    if (!snapshot.exists()) {
      showToast("방이 삭제되었거나 찾을 수 없습니다.");
      leaveRoom(false);
      return;
    }

    state.publicGame = snapshot.val();
    render();
    manageSecretSubscription();
    autoRevealIfNeeded();
    autoSettleIfNeeded();
  }, (error) => {
    console.error(error);
    showToast(`방 정보를 읽을 수 없습니다: ${error.message}`, 7000);
  });
}

function manageSecretSubscription() {
  const game = state.publicGame;
  if (!game || !state.roomCode) return;
  const shouldReadSecret = game.currentPlayerId === state.uid && ["declare", "challenge", "reveal", "settle"].includes(game.phase);

  if (!shouldReadSecret) {
    if (state.unsubSecret) state.unsubSecret();
    state.unsubSecret = null;
    state.secretDice = null;
    return;
  }

  if (state.unsubSecret) return;
  state.unsubSecret = onValue(secretRef(state.roomCode), (snapshot) => {
    state.secretDice = snapshot.val();
    renderControls();
  }, (error) => {
    console.warn("secret read failed", error);
  });
}

async function leaveRoom(updatePresence = true) {
  const code = state.roomCode;
  if (state.unsubPublic) state.unsubPublic();
  if (state.unsubSecret) state.unsubSecret();
  state.unsubPublic = null;
  state.unsubSecret = null;

  if (updatePresence && code && state.uid) {
    try {
      await update(publicRef(code), {
        [`players/${state.uid}/connected`]: false,
        updatedAt: Date.now()
      });
    } catch (error) {
      console.warn(error);
    }
  }

  state.roomCode = null;
  state.publicGame = null;
  state.secretDice = null;
  setUrlRoom(null);
  showScreen("setup");
}

async function startGame() {
  const game = state.publicGame;
  if (!game || game.hostUid !== state.uid) return;

  const players = sortedPlayers(game.players);
  if (players.length < RULES.minPlayers) {
    showToast("최소 2명이 필요합니다.");
    return;
  }

  const turnOrder = players.map((player) => player.uid);
  const updates = {
    status: "playing",
    phase: "roll",
    turnOrder,
    currentTurnIndex: 0,
    currentPlayerId: turnOrder[0],
    declaredNumber: null,
    challengerId: null,
    challengeCursorPlayerId: null,
    responses: null,
    revealDiceResult: null,
    revealTruth: null,
    settleApplied: false,
    nextScore: 1,
    scoreSlots: {},
    animation: null,
    updatedAt: Date.now(),
    lastEvent: `게임 시작! ${players[0].name}님의 차례입니다.`
  };

  for (const player of players) {
    updates[`players/${player.uid}/reservePieces`] = RULES.piecesPerPlayer - 1;
    updates[`players/${player.uid}/activePiece`] = true;
    updates[`players/${player.uid}/bridgePosition`] = 0;
    updates[`players/${player.uid}/finishedScores`] = [];
    updates[`players/${player.uid}/fallenCount`] = 0;
  }

  await update(currentPublicRef(), updates);
  await remove(secretRef(state.roomCode)).catch(() => {});
}

async function rollDice() {
  const game = state.publicGame;
  if (!isMyTurn(game) || game.phase !== "roll") return;

  const result = DICE_FACES[Math.floor(Math.random() * DICE_FACES.length)];
  const now = Date.now();
  await set(secretRef(state.roomCode), {
    ownerUid: state.uid,
    result,
    rolledAt: now,
    turnNonce: `${now}-${Math.random().toString(36).slice(2)}`
  });

  await update(currentPublicRef(), {
    phase: "declare",
    declaredNumber: null,
    challengerId: null,
    challengeCursorPlayerId: null,
    responses: {},
    revealDiceResult: null,
    revealTruth: null,
    settleApplied: false,
    animation: null,
    updatedAt: now,
    lastEvent: `${playerName(game, state.uid)}님이 주사위를 굴렸습니다. 숫자를 선언해 주세요.`
  });
}

async function declareNumber(number) {
  const game = state.publicGame;
  if (!isMyTurn(game) || game.phase !== "declare") return;

  const pendingPlayerId = nextResponder(game, game.currentPlayerId, {});
  if (!pendingPlayerId) {
    await applyEveryoneTrusted(number);
    return;
  }

  await update(currentPublicRef(), {
    phase: "challenge",
    declaredNumber: number,
    challengeCursorPlayerId: pendingPlayerId,
    responses: {},
    updatedAt: Date.now(),
    lastEvent: `${playerName(game, state.uid)}님이 “${number}”라고 선언했습니다. ${playerName(game, pendingPlayerId)}님, 믿을까요? 의심할까요?`
  });
}

async function trustDeclaration() {
  const game = state.publicGame;
  if (!game || game.phase !== "challenge" || game.challengeCursorPlayerId !== state.uid) return;

  const responses = { ...(game.responses || {}), [state.uid]: "trust" };
  const next = nextResponder(game, state.uid, responses);

  if (!next) {
    await runTransaction(currentPublicRef(), (fresh) => {
      if (!fresh || fresh.phase !== "challenge" || fresh.challengeCursorPlayerId !== state.uid) return fresh;
      const nextFresh = clone(fresh);
      nextFresh.responses = { ...(nextFresh.responses || {}), [state.uid]: "trust" };
      return resolveEveryoneTrusted(nextFresh);
    });
    return;
  }

  await update(currentPublicRef(), {
    [`responses/${state.uid}`]: "trust",
    challengeCursorPlayerId: next,
    updatedAt: Date.now(),
    lastEvent: `${playerName(game, state.uid)}님은 믿었습니다. ${playerName(game, next)}님 차례입니다.`
  });
}

async function challengeDeclaration() {
  const game = state.publicGame;
  if (!game || game.phase !== "challenge" || game.challengeCursorPlayerId !== state.uid) return;

  await update(currentPublicRef(), {
    phase: "reveal",
    challengerId: state.uid,
    revealDiceResult: null,
    revealTruth: null,
    updatedAt: Date.now(),
    lastEvent: `${playerName(game, state.uid)}님이 의심했습니다! 주사위를 공개합니다.`
  });
}

async function autoRevealIfNeeded() {
  const game = state.publicGame;
  if (!game || game.phase !== "reveal" || game.revealDiceResult != null) return;
  if (game.currentPlayerId !== state.uid || state.revealWorking) return;

  state.revealWorking = true;
  try {
    const secretSnap = await get(secretRef(state.roomCode));
    const secret = secretSnap.val();
    if (!secret || secret.ownerUid !== state.uid) return;

    const truth = secret.result !== "X" && Number(secret.result) === Number(game.declaredNumber);
    await update(currentPublicRef(), {
      phase: "settle",
      revealDiceResult: secret.result,
      revealTruth: truth,
      settleApplied: false,
      updatedAt: Date.now(),
      lastEvent: truth
        ? `주사위는 ${secret.result}! 진실이었습니다.`
        : `주사위는 ${secret.result}! 거짓말이 들켰습니다.`
    });
  } catch (error) {
    console.error(error);
  } finally {
    setTimeout(() => { state.revealWorking = false; }, 800);
  }
}

function autoSettleIfNeeded() {
  const game = state.publicGame;
  if (!game || game.phase !== "settle" || game.settleApplied || game.revealDiceResult == null) return;
  if (state.settleWorking) return;

  state.settleWorking = true;
  setTimeout(async () => {
    try {
      await runTransaction(currentPublicRef(), (fresh) => {
        if (!fresh || fresh.phase !== "settle" || fresh.settleApplied || fresh.revealDiceResult == null) return fresh;
        return resolveChallenge(fresh);
      });
    } catch (error) {
      console.error(error);
    } finally {
      setTimeout(() => { state.settleWorking = false; }, 1000);
    }
  }, 1500);
}

async function applyEveryoneTrusted(number) {
  await runTransaction(currentPublicRef(), (fresh) => {
    if (!fresh || fresh.phase !== "declare") return fresh;
    fresh.declaredNumber = number;
    return resolveEveryoneTrusted(fresh);
  });
}

function resolveEveryoneTrusted(game) {
  const currentId = game.currentPlayerId;
  const declared = Number(game.declaredNumber);
  const currentName = playerName(game, currentId);
  const before = normalizePlayer(game.players?.[currentId]);

  const result = movePiece(game, currentId, declared);
  const after = normalizePlayer(game.players?.[currentId]);

  game.lastEvent = result.finished
    ? `모두 믿었습니다. ${currentName}님의 말이 다리를 건너 ${result.score}점 칸에 도착했습니다.`
    : `모두 믿었습니다. ${currentName}님의 말이 ${declared}칸 전진했습니다.`;

  game.animation = makeMoveAnimation(currentId, before.bridgePosition, after.bridgePosition, result);
  return finishOrNextTurn(game, currentId);
}

function resolveChallenge(game) {
  const currentId = game.currentPlayerId;
  const challengerId = game.challengerId;
  const declared = Number(game.declaredNumber);
  const truth = Boolean(game.revealTruth);

  const loserId = truth ? challengerId : currentId;
  const moverId = truth ? currentId : challengerId;
  const loserBefore = normalizePlayer(game.players?.[loserId]);
  const moverBefore = normalizePlayer(game.players?.[moverId]);

  const dropResult = dropPiece(game, loserId);
  const moveResult = movePiece(game, moverId, declared);
  const moverAfter = normalizePlayer(game.players?.[moverId]);

  const loserName = playerName(game, loserId);
  const moverName = playerName(game, moverId);

  game.lastEvent = truth
    ? `${playerName(game, currentId)}님은 진실을 말했습니다. ${loserName}님의 말이 차오차오! ${moverName}님의 말은 ${declared}칸 전진합니다.`
    : `${playerName(game, currentId)}님의 거짓말이 들켰습니다. ${loserName}님의 말이 차오차오! ${moverName}님의 말은 ${declared}칸 전진합니다.`;

  game.animation = {
    nonce: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    type: "fall",
    playerId: loserId,
    fromPosition: loserBefore.bridgePosition ?? 0,
    movePlayerId: moverId,
    moveFrom: moverBefore.bridgePosition,
    moveTo: moverAfter.bridgePosition,
    finished: moveResult.finished,
    score: moveResult.score,
    removedScore: dropResult.removedScore || null,
    message: "차오차오!"
  };

  game.settleApplied = true;
  return finishOrNextTurn(game, currentId);
}

function movePiece(game, playerId, steps) {
  const player = normalizePlayer(game.players?.[playerId]);
  if (!player.activePiece) {
    if (player.reservePieces > 0) {
      player.reservePieces -= 1;
      player.activePiece = true;
      player.bridgePosition = 0;
    } else {
      game.players[playerId] = player;
      return { moved: false, finished: false };
    }
  }

  const from = Number(player.bridgePosition || 0);
  const to = from + steps;
  player.bridgePosition = to;

  let result = { moved: true, finished: false, from, to };
  if (to >= RULES.finishPosition) {
    const score = Number(game.nextScore || 1);
    if (score <= RULES.scoreSpaces) {
      const scores = asScores(player.finishedScores);
      scores.push(score);
      player.finishedScores = scores;
      game.scoreSlots = game.scoreSlots || {};
      game.scoreSlots[String(score)] = {
        playerId,
        color: player.color,
        name: player.name
      };
      game.nextScore = score + 1;
      result = { ...result, finished: true, score };
    }

    if (player.reservePieces > 0) {
      player.reservePieces -= 1;
      player.activePiece = true;
      player.bridgePosition = 0;
    } else {
      player.activePiece = false;
      player.bridgePosition = null;
    }
  }

  game.players[playerId] = player;
  return result;
}

function dropPiece(game, playerId) {
  const player = normalizePlayer(game.players?.[playerId]);
  const result = { dropped: false, removedScore: null };

  if (player.activePiece) {
    player.fallenCount = Number(player.fallenCount || 0) + 1;
    result.dropped = true;

    if (player.reservePieces > 0) {
      player.reservePieces -= 1;
      player.activePiece = true;
      player.bridgePosition = 0;
    } else {
      player.activePiece = false;
      player.bridgePosition = null;
    }
  } else {
    const scores = asScores(player.finishedScores);
    if (scores.length > 0) {
      const removedScore = Math.max(...scores);
      player.finishedScores = scores.filter((score) => score !== removedScore);
      if (game.scoreSlots) delete game.scoreSlots[String(removedScore)];
      result.removedScore = removedScore;
    }
  }

  game.players[playerId] = player;
  return result;
}

function finishOrNextTurn(game, fromPlayerId) {
  const winner = findThreeFinishWinner(game);
  if (winner) {
    game.phase = "gameover";
    game.status = "finished";
    game.winnerId = winner.uid;
    game.lastEvent = `${winner.name}님이 말 3개를 골인시켜 승리했습니다!`;
    game.updatedAt = Date.now();
    return game;
  }

  const pointWinner = shouldEndByPoints(game) ? findPointWinner(game) : null;
  if (pointWinner) {
    game.phase = "gameover";
    game.status = "finished";
    game.winnerId = pointWinner.uid;
    game.lastEvent = `더 이상 3개 골인이 어려워 점수합으로 종료합니다. ${pointWinner.name}님 승리!`;
    game.updatedAt = Date.now();
    return game;
  }

  const nextId = nextTurnPlayer(game, fromPlayerId);
  if (!nextId) {
    const fallbackWinner = findPointWinner(game);
    game.phase = "gameover";
    game.status = "finished";
    game.winnerId = fallbackWinner?.uid || null;
    game.lastEvent = fallbackWinner ? `더 이상 진행할 말이 없습니다. ${fallbackWinner.name}님 승리!` : "더 이상 진행할 말이 없습니다.";
    game.updatedAt = Date.now();
    return game;
  }

  game.phase = "roll";
  game.currentPlayerId = nextId;
  game.currentTurnIndex = (game.turnOrder || []).indexOf(nextId);
  game.declaredNumber = null;
  game.challengerId = null;
  game.challengeCursorPlayerId = null;
  game.responses = {};
  game.revealDiceResult = null;
  game.revealTruth = null;
  game.settleApplied = false;
  game.updatedAt = Date.now();
  game.lastEvent += ` 다음 차례는 ${playerName(game, nextId)}님입니다.`;
  return game;
}

async function restartGame() {
  const game = state.publicGame;
  if (!game || game.hostUid !== state.uid) return;
  await update(currentPublicRef(), {
    status: "waiting",
    phase: "lobby",
    turnOrder: null,
    currentPlayerId: null,
    currentTurnIndex: null,
    declaredNumber: null,
    challengerId: null,
    challengeCursorPlayerId: null,
    responses: null,
    revealDiceResult: null,
    revealTruth: null,
    winnerId: null,
    updatedAt: Date.now(),
    lastEvent: "다시 대기방으로 돌아왔습니다."
  });
  await remove(secretRef(state.roomCode)).catch(() => {});
}

function render() {
  const game = state.publicGame;
  if (!game) {
    showScreen("setup");
    return;
  }

  dom.copyRoomCodeBtn.textContent = state.roomCode || "";
  dom.copyRoomCodeBtn2.textContent = state.roomCode || "";

  if (game.status === "waiting" || game.phase === "lobby") {
    showScreen("lobby");
    renderLobby(game);
    return;
  }

  showScreen("game");
  renderGame(game);
}

function showScreen(name) {
  dom.setupScreen.classList.toggle("active", name === "setup");
  dom.lobbyScreen.classList.toggle("active", name === "lobby");
  dom.gameScreen.classList.toggle("active", name === "game");
}

function renderLobby(game) {
  const players = sortedPlayers(game.players);
  const isHost = game.hostUid === state.uid;

  dom.lobbyPlayers.innerHTML = players.map((player) => `
    <div class="lobby-player">
      <div class="identity">
        ${pawnHtml(player.color)}
        <div>
          <div class="name">${escapeHtml(player.name)}</div>
          <div class="muted">${player.uid === game.hostUid ? "방장" : "참가자"}${player.uid === state.uid ? " · 나" : ""}</div>
        </div>
      </div>
      <span class="badge">말 7개</span>
    </div>
  `).join("");

  dom.startGameBtn.disabled = !isHost || players.length < RULES.minPlayers;
  dom.hostNotice.textContent = isHost
    ? players.length < RULES.minPlayers ? "최소 2명이 입장해야 시작할 수 있습니다." : "방장입니다. 준비되면 게임을 시작하세요."
    : "방장이 게임을 시작할 때까지 기다려 주세요.";
}

function renderGame(game) {
  const currentName = playerName(game, game.currentPlayerId);
  dom.phaseLabel.textContent = phaseText(game.phase);
  dom.turnTitle.textContent = game.phase === "gameover" ? "게임 종료" : `현재 차례: ${currentName}`;
  dom.eventLog.textContent = game.lastEvent || "";

  renderBridge(game);
  renderScoreBoard(game);
  renderControls();
  renderPlayersPanel(game);
}

function renderBridge(game) {
  const playersByPosition = new Map();
  for (const player of Object.values(asPlayers(game.players))) {
    const normalized = normalizePlayer(player);
    if (!normalized.activePiece || normalized.bridgePosition == null) continue;
    const position = Math.max(0, Math.min(RULES.bridgeSpaces, Number(normalized.bridgePosition)));
    if (!playersByPosition.has(position)) playersByPosition.set(position, []);
    playersByPosition.get(position).push(normalized);
  }

  let html = "";
  for (let position = 0; position <= RULES.bridgeSpaces; position += 1) {
    const players = playersByPosition.get(position) || [];
    const label = position === 0 ? "출발" : `${position}`;
    html += `<div class="bridge-cell ${position === 0 ? "start" : ""}" data-pos="${position}">
      <div class="cell-label">${label}</div>
      <div class="cell-pawns">${players.map((player) => pawnHtml(player.color, "small", player.name)).join("")}</div>
      ${fallGhostHtml(game, position)}
    </div>`;
  }
  dom.bridge.innerHTML = html;

  if (game.animation?.nonce && state.seenAnimationNonce !== game.animation.nonce) {
    state.seenAnimationNonce = game.animation.nonce;
    showToast(game.animation.message || game.lastEvent || "차오차오!", 1600);
  }
}

function fallGhostHtml(game, position) {
  const animation = game.animation;
  if (!animation || animation.type !== "fall" || Number(animation.fromPosition ?? 0) !== position) return "";
  const player = normalizePlayer(game.players?.[animation.playerId]);
  return `
    <div class="fall-ghost">${pawnHtml(player.color, "small")}</div>
    <div class="fall-text">${escapeHtml(animation.message || "차오차오!")}</div>
  `;
}

function renderScoreBoard(game) {
  const slots = game.scoreSlots || {};
  let html = "";
  for (let score = 1; score <= RULES.scoreSpaces; score += 1) {
    const owner = slots[String(score)];
    html += `<div class="score-cell">
      <div class="score-number">${score}</div>
      ${owner ? `<div class="score-owner">${pawnHtml(owner.color, "tiny")}<span>${escapeHtml(owner.name)}</span></div>` : `<div class="muted">빈 칸</div>`}
    </div>`;
  }
  dom.scoreBoard.innerHTML = html;
}

function renderControls() {
  const game = state.publicGame;
  if (!game) return;

  const me = normalizePlayer(game.players?.[state.uid]);
  if (!me.uid) {
    dom.controls.innerHTML = `<p class="control-note">이 방의 참가자가 아닙니다.</p>`;
    return;
  }

  if (game.phase === "gameover") {
    const winner = game.players?.[game.winnerId];
    dom.controls.innerHTML = `
      <div class="dice-box"><div class="dice-result">🏆</div></div>
      <p class="control-note">승자: <strong>${escapeHtml(winner?.name || "없음")}</strong></p>
      ${game.hostUid === state.uid ? `<button id="restartBtn" class="primary">대기방으로 돌아가기</button>` : `<p class="control-note">방장이 다시 시작할 수 있습니다.</p>`}
    `;
    $("#restartBtn")?.addEventListener("click", restartGame);
    return;
  }

  if (game.phase === "roll") {
    if (isMyTurn(game)) {
      dom.controls.innerHTML = `
        <div class="dice-box"><div class="dice-result">?</div></div>
        <button id="rollBtn" class="primary">주사위 굴리기</button>
        <p class="control-note">결과는 내 화면에만 표시됩니다.</p>
      `;
      $("#rollBtn").addEventListener("click", rollDice);
    } else {
      dom.controls.innerHTML = `<p class="control-note">${escapeHtml(playerName(game, game.currentPlayerId))}님이 주사위를 굴릴 차례입니다.</p>`;
    }
    return;
  }

  if (game.phase === "declare") {
    if (isMyTurn(game)) {
      const result = state.secretDice?.result ?? "…";
      dom.controls.innerHTML = `
        <div class="dice-box"><div class="dice-result">${escapeHtml(String(result))}</div></div>
        <p class="control-note">실제 결과를 보고 1~4 중 하나를 선언하세요. X가 나오면 반드시 숫자로 거짓말해야 합니다.</p>
        <div class="declare-grid">
          ${[1, 2, 3, 4].map((num) => `<button class="declareBtn" data-num="${num}">${num}</button>`).join("")}
        </div>
      `;
      document.querySelectorAll(".declareBtn").forEach((button) => {
        button.addEventListener("click", () => declareNumber(Number(button.dataset.num)));
      });
    } else {
      dom.controls.innerHTML = `<p class="control-note">${escapeHtml(playerName(game, game.currentPlayerId))}님이 숫자를 선언하는 중입니다.</p>`;
    }
    return;
  }

  if (game.phase === "challenge") {
    const declared = game.declaredNumber;
    if (game.challengeCursorPlayerId === state.uid) {
      dom.controls.innerHTML = `
        <p class="control-note"><strong>${escapeHtml(playerName(game, game.currentPlayerId))}</strong>님이 <strong>${declared}</strong>이라고 선언했습니다.</p>
        <button id="trustBtn" class="success">믿기</button>
        <button id="challengeBtn" class="danger">의심하기</button>
      `;
      $("#trustBtn").addEventListener("click", trustDeclaration);
      $("#challengeBtn").addEventListener("click", challengeDeclaration);
    } else {
      const pendingName = playerName(game, game.challengeCursorPlayerId);
      dom.controls.innerHTML = `<p class="control-note">선언값: <strong>${declared}</strong><br>${escapeHtml(pendingName)}님이 믿을지 의심할지 선택하는 중입니다.</p>`;
    }
    return;
  }

  if (game.phase === "reveal" || game.phase === "settle") {
    const resultText = game.revealDiceResult == null ? "?" : String(game.revealDiceResult);
    dom.controls.innerHTML = `
      <div class="dice-box"><div class="dice-result">${escapeHtml(resultText)}</div></div>
      <p class="control-note">판정 중입니다. 잠시 후 말 이동과 낙하가 반영됩니다.</p>
    `;
    return;
  }

  dom.controls.innerHTML = `<p class="control-note">대기 중입니다.</p>`;
}

function renderPlayersPanel(game) {
  const players = orderPlayersForGame(game);
  dom.playersPanel.innerHTML = players.map((player) => {
    const normalized = normalizePlayer(player);
    const scores = asScores(normalized.finishedScores);
    const scoreTotal = scores.reduce((sum, score) => sum + Number(score), 0);
    const position = normalized.activePiece ? `${normalized.bridgePosition ?? 0}` : "없음";
    return `<div class="player-card ${normalized.uid === game.currentPlayerId ? "current" : ""}">
      <div class="identity">
        ${pawnHtml(normalized.color)}
        <div>
          <div class="name">${escapeHtml(normalized.name)}${normalized.uid === state.uid ? " · 나" : ""}</div>
          <div class="muted">${normalized.uid === game.hostUid ? "방장" : "플레이어"}</div>
        </div>
      </div>
      <div class="stats">
        <div>예비 말 <strong>${normalized.reservePieces}</strong></div>
        <div>위치 <strong>${position}</strong></div>
        <div>골인 <strong>${scores.length}</strong></div>
        <div>탈락 <strong>${normalized.fallenCount || 0}</strong></div>
        <div>점수합 <strong>${scoreTotal}</strong></div>
        <div class="score-chips">${scores.length ? scores.map((score) => `<span class="chip">${score}</span>`).join("") : `<span class="muted">점수 없음</span>`}</div>
      </div>
    </div>`;
  }).join("");
}

function showToast(message, duration = 2500) {
  if (!message) return;
  clearTimeout(state.toastTimer);
  dom.toast.textContent = message;
  dom.toast.classList.add("show");
  state.toastTimer = setTimeout(() => dom.toast.classList.remove("show"), duration);
}

function getPlayerName() {
  const name = dom.playerNameInput.value.trim();
  if (!name) {
    showToast("이름을 입력해 주세요.");
    dom.playerNameInput.focus();
    return "";
  }
  return name.slice(0, 12);
}

function ensureReady() {
  if (!state.db || !state.uid) {
    showToast("Firebase 연결이 아직 준비되지 않았습니다.");
    return false;
  }
  return true;
}

function generateRoomCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 4; i += 1) {
    code += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return code;
}

function copyRoomLink() {
  if (!state.roomCode) return;
  const url = new URL(location.href);
  url.searchParams.set("room", state.roomCode);
  navigator.clipboard?.writeText(url.toString()).then(() => {
    showToast("초대 링크를 복사했습니다.");
  }).catch(() => {
    showToast(`방 코드: ${state.roomCode}`);
  });
}

function setUrlRoom(code) {
  const url = new URL(location.href);
  if (code) url.searchParams.set("room", code);
  else url.searchParams.delete("room");
  history.replaceState(null, "", url.toString());
}

function publicRef(code) {
  return ref(state.db, `rooms/${code}/public`);
}

function currentPublicRef() {
  return publicRef(state.roomCode);
}

function secretRef(code) {
  return ref(state.db, `rooms/${code}/secret`);
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function asPlayers(players) {
  return players || {};
}

function sortedPlayers(players) {
  return Object.values(asPlayers(players)).map(normalizePlayer).sort((a, b) => Number(a.joinedAt || 0) - Number(b.joinedAt || 0));
}

function orderPlayersForGame(game) {
  const players = asPlayers(game.players);
  if (Array.isArray(game.turnOrder) && game.turnOrder.length) {
    return game.turnOrder.map((id) => players[id]).filter(Boolean).map(normalizePlayer);
  }
  return sortedPlayers(players);
}

function normalizePlayer(player = {}) {
  return {
    uid: player.uid || "",
    name: player.name || "이름 없음",
    color: player.color || "red",
    joinedAt: player.joinedAt || 0,
    reservePieces: Number(player.reservePieces || 0),
    activePiece: Boolean(player.activePiece),
    bridgePosition: player.bridgePosition == null ? null : Number(player.bridgePosition),
    finishedScores: asScores(player.finishedScores),
    fallenCount: Number(player.fallenCount || 0),
    connected: player.connected !== false
  };
}

function asScores(scores) {
  if (Array.isArray(scores)) return scores.filter((score) => score != null).map(Number);
  if (!scores || typeof scores !== "object") return [];
  return Object.values(scores).filter((score) => score != null).map(Number);
}

function isMyTurn(game) {
  return game?.currentPlayerId === state.uid;
}

function playerName(game, playerId) {
  return game?.players?.[playerId]?.name || "플레이어";
}

function nextResponder(game, fromPlayerId, responses = {}) {
  const order = game.turnOrder || [];
  if (!order.length) return null;
  const currentId = game.currentPlayerId;
  const startIndex = order.indexOf(fromPlayerId);
  for (let offset = 1; offset <= order.length; offset += 1) {
    const candidateId = order[(startIndex + offset) % order.length];
    if (candidateId === currentId) continue;
    if (responses[candidateId]) continue;
    const player = normalizePlayer(game.players?.[candidateId]);
    if (canRespond(player)) return candidateId;
  }
  return null;
}

function canRespond(player) {
  return Boolean(player.uid) && (player.activePiece || player.reservePieces > 0 || asScores(player.finishedScores).length > 0);
}

function nextTurnPlayer(game, fromPlayerId) {
  const order = game.turnOrder || [];
  if (!order.length) return null;
  const startIndex = Math.max(0, order.indexOf(fromPlayerId));
  for (let offset = 1; offset <= order.length; offset += 1) {
    const candidateId = order[(startIndex + offset) % order.length];
    const player = normalizePlayer(game.players?.[candidateId]);
    if (player.activePiece) return candidateId;
  }
  return null;
}

function findThreeFinishWinner(game) {
  return Object.values(asPlayers(game.players)).map(normalizePlayer).find((player) => asScores(player.finishedScores).length >= 3) || null;
}

function shouldEndByPoints(game) {
  if (Number(game.nextScore || 1) > RULES.scoreSpaces) return true;
  const players = Object.values(asPlayers(game.players)).map(normalizePlayer);
  const anyoneCanStillReachThree = players.some((player) => {
    const possibleFinishes = asScores(player.finishedScores).length + (player.activePiece ? 1 : 0) + Number(player.reservePieces || 0);
    return possibleFinishes >= 3;
  });
  const anyoneCanMove = players.some((player) => player.activePiece);
  return !anyoneCanStillReachThree || !anyoneCanMove;
}

function findPointWinner(game) {
  const players = Object.values(asPlayers(game.players)).map(normalizePlayer);
  return players.sort((a, b) => {
    const scoreDiff = scoreTotal(b) - scoreTotal(a);
    if (scoreDiff !== 0) return scoreDiff;
    return asScores(b.finishedScores).length - asScores(a.finishedScores).length;
  })[0] || null;
}

function scoreTotal(player) {
  return asScores(player.finishedScores).reduce((sum, score) => sum + Number(score), 0);
}

function makeMoveAnimation(playerId, fromPosition, toPosition, moveResult) {
  return {
    nonce: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    type: moveResult.finished ? "finish" : "move",
    playerId,
    fromPosition,
    toPosition,
    score: moveResult.score || null,
    message: moveResult.finished ? `${moveResult.score}점 칸에 도착!` : "전진!"
  };
}

function pawnHtml(colorId, size = "", title = "") {
  const color = COLORS.find((item) => item.id === colorId) || COLORS[0];
  const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
  return `<span class="pawn ${size}" style="background:${color.value}"${titleAttr}></span>`;
}

function phaseText(phase) {
  const map = {
    lobby: "대기방",
    roll: "주사위 굴리기",
    declare: "숫자 선언",
    challenge: "믿기 / 의심하기",
    reveal: "주사위 공개",
    settle: "판정 처리",
    gameover: "게임 종료"
  };
  return map[phase] || phase || "진행 중";
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}
