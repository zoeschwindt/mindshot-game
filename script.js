(() => {
  "use strict";

  // --- DOM ---
  const btnJugar = document.getElementById("btn-jugar");
  const pantallaInicio = document.getElementById("pantalla-inicio");
  const contenedorJuego = document.getElementById("contenedor-juego");
  const canvas = document.getElementById("gameCanvas");
  const sondasEl = document.getElementById("contador-sondas");
  const puntosEl = document.getElementById("contador-puntos");
  // CONFIG (nuevo): elementos del modal
  const btnConfig = document.getElementById("btn-config");
  const configModal = document.getElementById("config-modal");
  const btnCerrarConfig = document.getElementById("btn-cerrar-config");
  const toggleMusicBtn = document.getElementById("toggle-music");
  const toggleSfxBtn = document.getElementById("toggle-sfx");

  if (
    !btnJugar ||
    !pantallaInicio ||
    !contenedorJuego ||
    !canvas ||
    !sondasEl ||
    !puntosEl ||
    !btnConfig ||
    !configModal ||
    !btnCerrarConfig ||
    !toggleMusicBtn ||
    !toggleSfxBtn
  ) {
    // Si el HTML cambia, fallamos de forma explícita.
    throw new Error("Faltan elementos requeridos en el HTML (IDs del juego).");
  }

  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No se pudo obtener contexto 2D del canvas.");

  // --- HUD/Overlay ---
  const overlay = document.createElement("div");
  overlay.style.position = "absolute";
  overlay.style.inset = "0";
  overlay.style.display = "none";
  overlay.style.alignItems = "center";
  overlay.style.justifyContent = "center";
  overlay.style.flexDirection = "column";
  overlay.style.gap = "14px";
  overlay.style.background = "rgba(0,0,0,0.55)";
  overlay.style.color = "#e0e0e0";
  overlay.style.fontFamily = "Segoe UI, sans-serif";
  overlay.style.textAlign = "center";
  overlay.style.zIndex = "5";

  const overlayTitle = document.createElement("div");
  overlayTitle.style.fontSize = "2rem";
  overlayTitle.style.fontWeight = "800";
  const overlaySubtitle = document.createElement("div");
  overlaySubtitle.style.maxWidth = "420px";
  overlaySubtitle.style.padding = "0 16px";
  overlaySubtitle.style.opacity = "0.9";

  const overlayBtn = document.createElement("button");
  overlayBtn.textContent = "REINICIAR";
  overlayBtn.style.pointerEvents = "auto";

  overlay.appendChild(overlayTitle);
  overlay.appendChild(overlaySubtitle);
  overlay.appendChild(overlayBtn);
  contenedorJuego.appendChild(overlay);

  // --- Juego: estado ---
  const STATE = {
    running: false,
    ended: false,
    win: false,
    points: 0,
    probes: 10,
    feverThisShot: false, // Fiebre de Felicidad (solo dura este disparo)
  };

  // CONFIG (nuevo): estado de audio (sin audio real aún)
  let musicEnabled = true;
  let sfxEnabled = true;

  // --- Física ---
  const PHYS = {
    gravity: 1400, // px/s^2
    restitution: 1.0, // rebote elástico ideal
    linearDamping: 0.002, // ligera pérdida para estabilizar
    maxSpeed: 2600,
  };

  // Puntaje (nuevo)
  const SCORE = {
    gray: 500,
    happy: 1000,
    emotion: 100,
    bounce: 25,
    happyMultiplier: 2,
    happyMultiplierDuration: 8.0, // segundos
  };

  let scoreMultiplier = 1; // multiplicador temporal (por Recuerdo Alegre)
  let scoreMultiplierTimer = 0;

  // --- Entidades ---
  /** @type {{x:number,y:number,r:number,vx:number,vy:number,active:boolean}} */
  let projectile = { x: 0, y: 0, r: 16, vx: 0, vy: 0, active: false };
  /**
   * Targets (nuevo): múltiples tipos
   * @type {Array<{x:number,y:number,r:number,type:"gray"|"happy"|"emotion",color:string}>}
   */
  let targets = [];

  // --- Obstáculos & zonas ---
  /** @type {{x:number,y:number,w:number,h:number,phase:number,speed:number,amp:number,centerX:number,collectArmed:boolean}} */
  let bucket = {
    x: 0,
    y: 0,
    w: 220,
    h: 34,
    phase: 0,
    speed: 1.4, // rad/s
    amp: 0,
    centerX: 0,
    collectArmed: true,
  };

  /** @type {Array<{x:number,y:number,w:number,h:number}>} */
  let disgustBlocks = [];

  /** @type {{x:number,y:number,w:number,h:number,phase:number,speed:number,amp:number,centerX:number}} */
  let thoughtTrain = { x: 0, y: 0, w: 260, h: 22, phase: 0, speed: 1.15, amp: 0, centerX: 0 };

  /** @type {Array<{x:number,y:number,w:number,h:number,slow:number}>} */
  let anxietyClouds = [];

  let worldTime = 0;

  // --- Input (touch & mouse via Pointer Events) ---
  const input = {
    aiming: false,
    pointerId: null,
    x: 0,
    y: 0,
    dragX: 0,
    dragY: 0,
  };

  // Canvas scaling (HiDPI)
  let W = 0;
  let H = 0;
  let DPR = 1;

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function pointInRect(px, py, rect) {
    return px >= rect.x && px <= rect.x + rect.w && py >= rect.y && py <= rect.y + rect.h;
  }

  function dist2(ax, ay, bx, by) {
    const dx = ax - bx;
    const dy = ay - by;
    return dx * dx + dy * dy;
  }

  function updateHUD() {
    sondasEl.textContent = String(STATE.probes);
    puntosEl.textContent = String(STATE.points);
  }

  // CONFIG (nuevo): UI
  function updateConfigUI() {
    toggleMusicBtn.textContent = `Música: ${musicEnabled ? "ON" : "OFF"}`;
    toggleSfxBtn.textContent = `Efectos: ${sfxEnabled ? "ON" : "OFF"}`;
    toggleMusicBtn.classList.toggle("is-off", !musicEnabled);
    toggleSfxBtn.classList.toggle("is-off", !sfxEnabled);
  }

  function openConfig() {
    updateConfigUI();
    configModal.classList.remove("hidden");
  }

  function closeConfig() {
    configModal.classList.add("hidden");
  }

  function countGrays() {
    let n = 0;
    for (const t of targets) if (t.type === "gray") n++;
    return n;
  }

  function awardPoints(base, { applyFever = true } = {}) {
    const feverFactor = applyFever && STATE.feverThisShot ? 3 : 1;
    const total = Math.round(base * scoreMultiplier * feverFactor);
    STATE.points += total;
    updateHUD();
  }

  function showOverlay(title, subtitle) {
    overlayTitle.textContent = title;
    overlaySubtitle.textContent = subtitle;
    overlay.style.display = "flex";
  }

  function hideOverlay() {
    overlay.style.display = "none";
  }

  function resizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    DPR = Math.max(1, Math.floor(window.devicePixelRatio || 1));
    W = Math.max(1, Math.floor(rect.width));
    H = Math.max(1, Math.floor(rect.height));
    canvas.width = Math.floor(W * DPR);
    canvas.height = Math.floor(H * DPR);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    layoutObstacles();
  }

  function layoutObstacles() {
    if (W <= 0 || H <= 0) return;

    // Bucket (Depósito de Recuerdos): base, oscilante.
    bucket.w = clamp(W * 0.34, 180, 320);
    bucket.h = clamp(H * 0.05, 28, 44);
    bucket.y = H - bucket.h - 10;
    bucket.centerX = W * 0.5;
    bucket.amp = Math.max(0, (W - bucket.w) * 0.42);
    bucket.x = bucket.centerX - bucket.w / 2;

    // Bloques de Desagrado: un par de estructuras estáticas.
    const bw = clamp(W * 0.14, 90, 150);
    const bh = clamp(H * 0.18, 120, 210);
    const by = H * 0.58;
    disgustBlocks = [
      { x: W * 0.12, y: by, w: bw, h: bh },
      { x: W * 0.74, y: H * 0.48, w: bw, h: bh * 0.9 },
    ];

    // Tren de Pensamiento: plataforma móvil horizontal en el medio.
    thoughtTrain.w = clamp(W * 0.36, 210, 360);
    thoughtTrain.h = clamp(H * 0.035, 18, 28);
    thoughtTrain.y = H * 0.46;
    thoughtTrain.centerX = W * 0.5;
    thoughtTrain.amp = Math.max(0, (W - thoughtTrain.w) * 0.38);
    thoughtTrain.x = thoughtTrain.centerX - thoughtTrain.w / 2;

    // Nubes de Ansiedad: zonas translúcidas (sin colisión).
    const cw = clamp(W * 0.34, 220, 420);
    const ch = clamp(H * 0.18, 140, 240);
    anxietyClouds = [
      { x: W * 0.08, y: H * 0.22, w: cw, h: ch, slow: 0.55 },
      { x: W * 0.56, y: H * 0.30, w: cw, h: ch, slow: 0.55 },
    ];
  }

  function spawnProjectile() {
    // Disparo desde la parte superior (centrado)
    projectile = {
      x: W * 0.5,
      y: 70,
      r: 16,
      vx: 0,
      vy: 0,
      active: false,
    };
    bucket.collectArmed = true;
  }

  function randomTargetPos(radius, existing) {
    const padding = 14;
    const margin = 10; // margen de seguridad entre esfera y obstáculo

    // Nota mobile: W/H ya están en coordenadas CSS del canvas (no más ancho que el canvas visible).
    const x = padding + radius + Math.random() * (W - 2 * (padding + radius));
    const y = H * 0.22 + radius + Math.random() * (H * 0.72 - 2 * radius);

    // evitar spawn del proyectil
    if (dist2(x, y, W * 0.5, 70) <= (radius + projectile.r + 90) ** 2) return null;

    // evitar bucket y obstáculos sólidos (aprox)
    const inBucketZone = x >= bucket.x - radius - margin && x <= bucket.x + bucket.w + radius + margin && y >= bucket.y - radius - 40 - margin;
    if (inBucketZone) return null;

    const rects = [...disgustBlocks, thoughtTrain];
    for (const rct of rects) {
      const cx = clamp(x, rct.x, rct.x + rct.w);
      const cy = clamp(y, rct.y, rct.y + rct.h);
      if (dist2(x, y, cx, cy) < (radius + margin) ** 2) return null;
    }

    for (const t of existing) {
      if (dist2(x, y, t.x, t.y) < (radius + t.r + margin) ** 2) return null;
    }
    return { x, y };
  }

  function generateTargets() {
    // Targets (nuevo):
    // - Recuerdos Desvanecidos (grises): críticos para ganar
    // - Recuerdos Alegres (naranjas): bonus + multiplicador temporal; se reubican cada turno
    // - Esferas de Emoción (colores): puntaje bajo, no críticas
    const grayCount = 7;
    const happyCount = 2;
    const emotionCount = 6;

    const minR = 18;
    const maxR = 30;

    targets = [];
    const maxTries = 1400;
    let tries = 0;

    const addTarget = (type, color) => {
      const r = minR + Math.random() * (maxR - minR);
      const pos = randomTargetPos(r, targets);
      if (!pos) return false;
      targets.push({ x: pos.x, y: pos.y, r, type, color });
      return true;
    };

    while (tries < maxTries && targets.filter((t) => t.type === "gray").length < grayCount) {
      tries++;
      addTarget("gray", "#9b9b9b");
    }

    tries = 0;
    while (tries < maxTries && targets.filter((t) => t.type === "happy").length < happyCount) {
      tries++;
      addTarget("happy", "#ff8a00");
    }

    const palette = ["#00ffff", "#ff00ff", "#00ff66", "#ff3355", "#8a5bff"];
    tries = 0;
    while (tries < maxTries && targets.filter((t) => t.type === "emotion").length < emotionCount) {
      tries++;
      const c = palette[Math.floor(Math.random() * palette.length)];
      addTarget("emotion", c);
    }
  }

  function repositionHappyMemories() {
    // Recuerdos Alegres (nuevo): cambian de posición cada turno
    const existing = targets.filter((t) => t.type !== "happy");
    for (const t of targets) {
      if (t.type !== "happy") continue;
      let ok = false;
      for (let k = 0; k < 120 && !ok; k++) {
        const pos = randomTargetPos(t.r, [...existing, ...targets.filter((x) => x !== t && x.type === "happy")]);
        if (!pos) continue;
        t.x = pos.x;
        t.y = pos.y;
        ok = true;
      }
      existing.push(t);
    }
  }

  function endTurn() {
    projectile.active = false;
    spawnProjectile();
    STATE.feverThisShot = false;
    // al finalizar el turno, evaluar victoria/derrota
    checkEndConditions();
  }

  function resetGame() {
    STATE.ended = false;
    STATE.win = false;
    STATE.points = 0;
    STATE.probes = 10;
    STATE.feverThisShot = false;
    scoreMultiplier = 1;
    scoreMultiplierTimer = 0;
    updateHUD();
    hideOverlay();

    worldTime = 0;
    bucket.phase = 0;
    thoughtTrain.phase = 0;
    layoutObstacles();
    spawnProjectile();
    generateTargets();
  }

  function startGame() {
    pantallaInicio.classList.add("hidden");
    contenedorJuego.classList.remove("hidden");

    // Asegurar que el canvas ocupa el contenedor.
    canvas.style.width = "100%";
    canvas.style.height = "100%";

    resizeCanvas();
    resetGame();

    if (!STATE.running) {
      STATE.running = true;
      lastTs = performance.now();
      requestAnimationFrame(loop);
    }
  }

  function endGame(win) {
    STATE.ended = true;
    STATE.win = win;
    input.aiming = false;
    projectile.active = false;

    if (win) {
      showOverlay("VICTORIA", `Eliminaste todos los Recuerdos Desvanecidos. Puntos: ${STATE.points}`);
    } else {
      showOverlay("DERROTA", "Te quedaste sin Sondas Mentales y aún quedan Recuerdos Desvanecidos.");
    }
  }

  // --- Controles ---
  function canvasToLocal(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (clientX - rect.left) * (W / rect.width),
      y: (clientY - rect.top) * (H / rect.height),
    };
  }

  function canAim() {
    return !STATE.ended && STATE.probes > 0 && !projectile.active;
  }

  function onPointerDown(e) {
    if (!STATE.running) return;
    if (!canAim()) return;

    const p = canvasToLocal(e.clientX, e.clientY);
    input.aiming = true;
    input.pointerId = e.pointerId;
    input.x = projectile.x;
    input.y = projectile.y;
    input.dragX = p.x;
    input.dragY = p.y;

    canvas.setPointerCapture?.(e.pointerId);
    e.preventDefault?.();
  }

  function onPointerMove(e) {
    if (!input.aiming) return;
    if (input.pointerId !== e.pointerId) return;
    const p = canvasToLocal(e.clientX, e.clientY);
    input.dragX = p.x;
    input.dragY = p.y;
    e.preventDefault?.();
  }

  function onPointerUp(e) {
    if (!input.aiming) return;
    if (input.pointerId !== e.pointerId) return;

    input.aiming = false;
    input.pointerId = null;

    // Vector de disparo: desde el spawn hacia el punto soltado (drag),
    // invertido para que "tirar hacia abajo" dispare hacia abajo.
    const dx = input.x - input.dragX;
    const dy = input.y - input.dragY;

    const power = 8.5; // tuning
    let vx = dx * power;
    let vy = dy * power;

    const sp = Math.hypot(vx, vy);
    if (sp < 180) {
      // Arrastre muy corto: no gastar sonda.
      spawnProjectile();
      return;
    }

    const max = PHYS.maxSpeed;
    if (sp > max) {
      const k = max / sp;
      vx *= k;
      vy *= k;
    }

    STATE.probes = Math.max(0, STATE.probes - 1);
    updateHUD();

    projectile.vx = vx;
    projectile.vy = vy;
    projectile.active = true;
    // TURNO (nuevo): al lanzar una sonda, reinicia estados del disparo y reubica naranjas
    STATE.feverThisShot = false;
    repositionHappyMemories();

    e.preventDefault?.();
  }

  // --- Simulación & colisiones ---
  function resolveCircleRectElastic(circle, rect, restitution) {
    // closest point on AABB to circle center
    const cx = clamp(circle.x, rect.x, rect.x + rect.w);
    const cy = clamp(circle.y, rect.y, rect.y + rect.h);
    let dx = circle.x - cx;
    let dy = circle.y - cy;
    let d2 = dx * dx + dy * dy;

    const r = circle.r;
    if (d2 > r * r) return false;

    let nx = 0;
    let ny = 0;
    let d = Math.sqrt(d2);

    if (d === 0) {
      // Centro dentro del rect o en un borde exacto: elegir normal por mínima penetración.
      const leftPen = Math.abs(circle.x - rect.x);
      const rightPen = Math.abs(rect.x + rect.w - circle.x);
      const topPen = Math.abs(circle.y - rect.y);
      const bottomPen = Math.abs(rect.y + rect.h - circle.y);
      const m = Math.min(leftPen, rightPen, topPen, bottomPen);
      if (m === leftPen) {
        nx = -1;
        ny = 0;
      } else if (m === rightPen) {
        nx = 1;
        ny = 0;
      } else if (m === topPen) {
        nx = 0;
        ny = -1;
      } else {
        nx = 0;
        ny = 1;
      }
      d = 0;
    } else {
      nx = dx / d;
      ny = dy / d;
    }

    // Push out
    const overlap = r - d;
    if (overlap > 0) {
      const pushOut = overlap + 0.5;
      circle.x += nx * pushOut;
      circle.y += ny * pushOut;
    }

    // Reflect velocity
    const vn = circle.vx * nx + circle.vy * ny;
    let bounced = false;
    if (vn < 0) {
      const j = (1 + restitution) * vn;
      circle.vx -= j * nx;
      circle.vy -= j * ny;
      bounced = true;
    }

    return bounced;
  }

  function updateObstacles(dt) {
    worldTime += dt;

    // Bucket oscila con sinusoide
    bucket.phase += bucket.speed * dt;
    bucket.x = bucket.centerX - bucket.w / 2 + Math.sin(bucket.phase) * bucket.amp;

    // Plataforma móvil (Tren de Pensamiento)
    thoughtTrain.phase += thoughtTrain.speed * dt;
    thoughtTrain.x = thoughtTrain.centerX - thoughtTrain.w / 2 + Math.sin(thoughtTrain.phase) * thoughtTrain.amp;
  }

  function integrate(dt) {
    if (!projectile.active) return;

    // Efecto Nubes de Ansiedad (zonas sin colisión): ralentizan gravedad y velocidad.
    let slow = 1;
    for (const c of anxietyClouds) {
      if (pointInRect(projectile.x, projectile.y, c)) slow = Math.min(slow, c.slow);
    }

    // Gravedad (modulada por slow)
    projectile.vy += PHYS.gravity * slow * dt;

    // Damping suave
    const damp = Math.max(0, 1 - PHYS.linearDamping * (dt * 1000));
    projectile.vx *= damp;
    projectile.vy *= damp;

    // Ralentización extra de velocidad dentro de nube (sin “frenar en seco”).
    if (slow < 1) {
      const perFrame = 0.92; // a ~60fps
      const k = Math.pow(perFrame, dt * 60);
      projectile.vx *= k;
      projectile.vy *= k;
    }

    const prevX = projectile.x;
    const prevY = projectile.y;
    projectile.x += projectile.vx * dt;
    projectile.y += projectile.vy * dt;

    const r = projectile.r;
    const e = PHYS.restitution;

    // Colisiones con obstáculos sólidos (rectángulos)
    for (const b of disgustBlocks) {
      resolveCircleRectElastic(projectile, b, e);
    }
    resolveCircleRectElastic(projectile, thoughtTrain, e);

    // Bucket (corrección): NO rebota. Al tocar la tapa, destruye la sonda.
    // Si bucket.collectArmed está armado, recupera +1 sonda.
    const topY = bucket.y;
    const withinX = projectile.x >= bucket.x - r && projectile.x <= bucket.x + bucket.w + r;
    const crossedTop = prevY + r <= topY && projectile.y + r >= topY;
    if (withinX && crossedTop && projectile.vy > 0) {
      if (bucket.collectArmed) {
        STATE.probes += 1;
        updateHUD();
        bucket.collectArmed = false;
      }
      // desaparecer/desactivar al instante (fin de turno)
      endTurn();
      return;
    }
    // Rearmar el recolector cuando la sonda se aleja del bucket.
    if (!bucket.collectArmed) {
      const away = projectile.y + r < bucket.y - 30 || projectile.x < bucket.x - r - 30 || projectile.x > bucket.x + bucket.w + r + 30;
      if (away) bucket.collectArmed = true;
    }

    // Rebote contra bordes (elástico) — excepto el suelo (corrección)
    if (projectile.x < r) {
      projectile.x = r;
      projectile.vx = Math.abs(projectile.vx) * e;
    } else if (projectile.x > W - r) {
      projectile.x = W - r;
      projectile.vx = -Math.abs(projectile.vx) * e;
    }

    if (projectile.y < r) {
      projectile.y = r;
      projectile.vy = Math.abs(projectile.vy) * e;
    }

    // Suelo (corrección): si toca/pasa el límite inferior, cae al vacío y se destruye
    if (projectile.y + r >= H) {
      endTurn();
      return;
    }

    // Colisión con objetivos (PUNTOS: ÚNICAMENTE AQUÍ)
    for (let i = targets.length - 1; i >= 0; i--) {
      const t = targets[i];
      const rr = projectile.r + t.r;
      if (dist2(projectile.x, projectile.y, t.x, t.y) <= rr * rr) {
        // Resolver choque elástico entre círculos (objetivo estático).
        // 1) Normal de colisión (desde objetivo hacia proyectil).
        let nx = projectile.x - t.x;
        let ny = projectile.y - t.y;
        let d = Math.hypot(nx, ny);
        if (d === 0) {
          nx = 1;
          ny = 0;
          d = 1;
        } else {
          nx /= d;
          ny /= d;
        }

        // 2) Corrección de penetración (separar el proyectil del objetivo).
        const overlap = rr - d;
        if (overlap > 0) {
          const pushOut = overlap + 0.5; // epsilon para evitar re-colisión inmediata
          projectile.x += nx * pushOut;
          projectile.y += ny * pushOut;
        }

        // 3) Rebote: reflejar la velocidad sobre la normal.
        // v' = v - (1+e) * (v·n) * n
        const vn = projectile.vx * nx + projectile.vy * ny;
        if (vn < 0) {
          const j = (1 + e) * vn;
          projectile.vx -= j * nx;
          projectile.vy -= j * ny;
        }

        // 4) Recién después: puntaje + lógica de fiebre/multiplicador, y eliminar objetivo.
        const grayBefore = countGrays();

        if (t.type === "gray") {
          // El último gris NO se triplica; la fiebre aplica a lo restante en este disparo.
          awardPoints(SCORE.gray, { applyFever: false });
        } else if (t.type === "happy") {
          awardPoints(SCORE.happy);
          scoreMultiplier = SCORE.happyMultiplier;
          scoreMultiplierTimer = SCORE.happyMultiplierDuration;
        } else {
          awardPoints(SCORE.emotion);
        }

        // Colisión única: eliminar inmediatamente y cortar para evitar múltiples choques en un frame.
        targets.splice(i, 1);

        // Fiebre de Felicidad (nuevo): se activa al destruir el último gris
        if (t.type === "gray" && grayBefore === 1 && countGrays() === 0) {
          STATE.feverThisShot = true;
        }

        break;
      }
    }

    // Si el proyectil se "duerme", permitir siguiente disparo.
    const speed = Math.hypot(projectile.vx, projectile.vy);
    if (speed < 35) {
      endTurn();
    }
  }

  function checkEndConditions() {
    if (STATE.ended) return;
    const graysLeft = countGrays();
    if (graysLeft === 0 && !projectile.active) {
      endGame(true);
      return;
    }
    if (STATE.probes === 0 && graysLeft > 0 && !projectile.active) endGame(false);
  }

  // --- Render ---
  function drawBackground() {
    ctx.fillStyle = "#050505";
    ctx.fillRect(0, 0, W, H);

    // brillo sutil
    const g = ctx.createRadialGradient(W * 0.5, H * 0.2, 40, W * 0.5, H * 0.2, Math.max(W, H));
    g.addColorStop(0, "rgba(0,255,255,0.10)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }

  function drawTargets() {
    for (const t of targets) {
      ctx.beginPath();
      ctx.arc(t.x, t.y, t.r, 0, Math.PI * 2);
      ctx.fillStyle = t.color;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "rgba(255,255,255,0.15)";
      ctx.stroke();
    }
  }

  function drawAnxietyClouds() {
    for (const c of anxietyClouds) {
      ctx.fillStyle = "rgba(130, 80, 255, 0.14)";
      ctx.strokeStyle = "rgba(180, 140, 255, 0.20)";
      ctx.lineWidth = 2;
      const radius = 18;
      // Rounded rect
      ctx.beginPath();
      const x = c.x,
        y = c.y,
        w = c.w,
        h = c.h,
        rr = Math.min(radius, w / 2, h / 2);
      ctx.moveTo(x + rr, y);
      ctx.arcTo(x + w, y, x + w, y + h, rr);
      ctx.arcTo(x + w, y + h, x, y + h, rr);
      ctx.arcTo(x, y + h, x, y, rr);
      ctx.arcTo(x, y, x + w, y, rr);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  }

  function drawDisgustBlocks() {
    for (const b of disgustBlocks) {
      ctx.fillStyle = "#2a2a2a";
      ctx.fillRect(b.x, b.y, b.w, b.h);
      ctx.strokeStyle = "rgba(255, 0, 255, 0.22)";
      ctx.lineWidth = 2;
      ctx.strokeRect(b.x + 1, b.y + 1, b.w - 2, b.h - 2);
    }
  }

  function drawThoughtTrain() {
    ctx.fillStyle = "rgba(0, 255, 255, 0.16)";
    ctx.fillRect(thoughtTrain.x, thoughtTrain.y, thoughtTrain.w, thoughtTrain.h);
    ctx.strokeStyle = "rgba(0, 255, 255, 0.30)";
    ctx.lineWidth = 2;
    ctx.strokeRect(thoughtTrain.x + 1, thoughtTrain.y + 1, thoughtTrain.w - 2, thoughtTrain.h - 2);
  }

  function drawBucket() {
    ctx.fillStyle = "rgba(255, 204, 0, 0.16)";
    ctx.fillRect(bucket.x, bucket.y, bucket.w, bucket.h);
    // tapa superior más marcada
    ctx.fillStyle = "rgba(255, 204, 0, 0.30)";
    ctx.fillRect(bucket.x, bucket.y, bucket.w, 6);
    ctx.strokeStyle = "rgba(255, 204, 0, 0.35)";
    ctx.lineWidth = 2;
    ctx.strokeRect(bucket.x + 1, bucket.y + 1, bucket.w - 2, bucket.h - 2);
  }

  function drawProjectile() {
    // Proyectil "mental"
    const fever = projectile.active && STATE.feverThisShot;

    // Halo/brillo cuando la Fiebre de Felicidad está activa (feedback visual)
    if (fever) {
      const pulse = 0.55 + 0.45 * Math.sin(worldTime * 10);
      const glowR = projectile.r * (1.9 + 0.2 * pulse);
      const g = ctx.createRadialGradient(projectile.x, projectile.y, projectile.r * 0.25, projectile.x, projectile.y, glowR);
      g.addColorStop(0, `rgba(255, 220, 80, ${0.55 + 0.25 * pulse})`);
      g.addColorStop(0.55, `rgba(255, 140, 0, ${0.22 + 0.18 * pulse})`);
      g.addColorStop(1, "rgba(255, 140, 0, 0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(projectile.x, projectile.y, glowR, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.beginPath();
    ctx.arc(projectile.x, projectile.y, projectile.r, 0, Math.PI * 2);
    ctx.fillStyle = fever ? "#ffd24a" : "#ff00ff";
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = fever ? "rgba(255,255,255,0.38)" : "rgba(255,255,255,0.20)";
    ctx.stroke();
  }

  function drawAimGuide() {
    if (!input.aiming) return;

    const dx = input.dragX - projectile.x;
    const dy = input.dragY - projectile.y;
    const pull = clamp(Math.hypot(dx, dy), 0, 140);
    const alpha = clamp(pull / 140, 0, 1);

    // Línea de arrastre
    ctx.lineWidth = 3;
    ctx.strokeStyle = `rgba(0,255,255,${0.15 + 0.55 * alpha})`;
    ctx.beginPath();
    ctx.moveTo(projectile.x, projectile.y);
    ctx.lineTo(input.dragX, input.dragY);
    ctx.stroke();

    // Punto donde está el dedo
    ctx.fillStyle = `rgba(0,255,255,${0.25 + 0.5 * alpha})`;
    ctx.beginPath();
    ctx.arc(input.dragX, input.dragY, 8, 0, Math.PI * 2);
    ctx.fill();
  }

  // --- Loop ---
  let lastTs = 0;
  function loop(ts) {
    if (!STATE.running) return;
    const dt = clamp((ts - lastTs) / 1000, 0, 1 / 20);
    lastTs = ts;

    // Update global (nuevo): obstáculos y multiplicador temporal
    updateObstacles(dt);
    if (scoreMultiplierTimer > 0) {
      scoreMultiplierTimer = Math.max(0, scoreMultiplierTimer - dt);
      if (scoreMultiplierTimer === 0) scoreMultiplier = 1;
    }

    integrate(dt);
    checkEndConditions();

    drawBackground();
    drawAnxietyClouds();
    drawDisgustBlocks();
    drawThoughtTrain();
    drawBucket();
    drawTargets();
    drawProjectile();
    drawAimGuide();

    requestAnimationFrame(loop);
  }

  // --- Eventos ---
  btnJugar.addEventListener("click", startGame);
  overlayBtn.addEventListener("click", () => {
    resizeCanvas();
    resetGame();
  });

  // CONFIG (nuevo): abrir/cerrar y toggles
  btnConfig.addEventListener("click", (e) => {
    e.preventDefault();
    openConfig();
  });
  btnCerrarConfig.addEventListener("click", (e) => {
    e.preventDefault();
    closeConfig();
  });
  configModal.addEventListener("click", (e) => {
    if (e.target === configModal) closeConfig();
  });
  toggleMusicBtn.addEventListener("click", () => {
    musicEnabled = !musicEnabled;
    updateConfigUI();
  });
  toggleSfxBtn.addEventListener("click", () => {
    sfxEnabled = !sfxEnabled;
    updateConfigUI();
  });

  // Pointer events para mobile y desktop
  canvas.style.touchAction = "none";
  canvas.addEventListener("pointerdown", onPointerDown, { passive: false });
  canvas.addEventListener("pointermove", onPointerMove, { passive: false });
  canvas.addEventListener("pointerup", onPointerUp, { passive: false });
  canvas.addEventListener("pointercancel", onPointerUp, { passive: false });

  window.addEventListener("resize", () => {
    if (!STATE.running) return;
    resizeCanvas();
    // Reposicionar el proyectil si no está en vuelo, para no quedar fuera.
    if (!projectile.active) spawnProjectile();
  });
})();
