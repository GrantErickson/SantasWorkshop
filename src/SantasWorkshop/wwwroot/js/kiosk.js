import { $, $$, api, applyBranding, countTo, esc, glanceHtml, hasGlance, practicalHtml, snow } from "./common.js";
import { renderBlueprint } from "./blueprint.js";
import { thinkingMachine } from "./thinking-machine.js";
import { hushMusic, setUpSound, sfx, showNowPlaying, startMachine, startMusic } from "./sound.js";
import { makeFlip, waitForPicture } from "./picture.js";

const RESULT_IDLE_SECONDS = 120; // reset to the start screen after this long without a touch
const ASK_IDLE_SECONDS = 75;     // clear a half-typed wish someone walked away from
const GLANCE_SECONDS = 8;        // how long the at-a-glance answer shows before its card turns over to the details
const TURN_GAP_MS = 1800;        // the result screen's two cards never turn over on their own within this long of each other
const HOURS_COUNT_DELAY_MS = 1700; // the at-a-glance hours start counting up as their ribbon pops in (.glance-hours in kiosk.css)

const IDEAS = [
  "do our expense reports", "triage the support inbox", "write proposals", "take meeting notes",
  "reconcile invoices", "answer HR policy questions", "build the monthly report", "schedule meetings",
  "onboard new hires", "review contracts", "enter data from PDFs", "follow up with leads",
  "update the CRM", "write job descriptions", "answer the same customer questions", "track inventory",
];

// What the elves are up to while Claude works. Each wish opens with a random first line, then continues through a
// shuffled deck of the workshop lines. Slow answers get the "still going" lines.
const WORKING_OPENERS = [
  "Reading your wish… twice.",
  "Unrolling a fresh sheet of blueprint paper…",
  "Sharpening the candy-cane pencils…",
  "Waking up the night-shift elves…",
  "Rolling up tiny sleeves…",
  "Clearing a workbench for your wish…",
  "Ringing the workshop bell. Everybody up!",
  "Pinning your wish to the big corkboard…",
];

const WORKING_LINES = [
  "Consulting the North Pole engineering department…",
  "Drafting the blueprint…",
  "Measuring twice, wrapping once…",
  "Tightening the jingle bolts…",
  "Oiling the gingerbread gears…",
  "Untangling the fairy lights…",
  "Calibrating the snow-globe brain…",
  "Asking Rudolph for a second opinion…",
  "Borrowing a wrench from Mrs. Claus…",
  "Hammering in the peppermint rivets…",
  "Testing the conveyor belt with a fruitcake…",
  "Looking for the left-handed candy-cane wrench…",
  "Counting the sprockets. Then counting them again…",
  "Tuning the jingle bells to the right key…",
  "Wiring up the tinsel. Carefully…",
  "Adding a few extra gears, just in case…",
  "Teaching the robot arm to wave…",
  "Topping up the cocoa tank…",
  "Polishing the brass pipes…",
  "Checking the elves' break schedule…",
  "Asking the snowmen to keep things cool…",
  "Sweeping up the glitter…",
  "Running it past the head elf…",
  "Borrowing power from the toy train set…",
  "Asking the penguins for directions. Wrong pole…",
  "Shooing the reindeer off the blueprints…",
  "Swapping the squeaky wheel for a jingly one…",
  "Bolting on a bigger funnel…",
  "Finding the dull parts of your week to automate…",
  "Converting busywork into holiday cheer…",
  "Estimating the hours you'll get back…",
  "Doing the math on your new free time…",
  "Looking up how AI could really do this…",
  "Picking a first step you could try on Monday…",
  "Writing it all down in our neatest handwriting…",
  "Checking it twice…",
  "Adding a bow on top…",
];

const WORKING_SLOW = [
  "Still going! The best machines take a little longer…",
  "The elves have called in reinforcements…",
  "Almost there. One last tinsel adjustment…",
  "Santa wants to see this one personally…",
  "Just tightening the very last bolt…",
];

const WORKING_LINE_SECONDS = 2.6;
const WORKING_SLOW_AFTER_SECONDS = 18;

let config;
let kioskKey = "";
let idleTimer = 0;
let idleDeadline = 0;
let idleSeconds = 0;
let recognition = null;
let resultFlip;
let pictureWatch = null; // stops checking for the last guest's picture when the next guest starts
let answerTimer = 0;
let answerGeneration = 0; // bumps for each wish, so a late timer from the last guest's answer does nothing
let lastTurn = 0;

init();

async function init() {
  snow($("#snow"));

  // ?key=... arrives once when staff open the kiosk; remember it and tidy the address bar.
  const params = new URLSearchParams(location.search);
  if (params.has("key")) {
    kioskKey = params.get("key");
    try { localStorage.setItem("kioskKey", kioskKey); } catch { /* private mode */ }
    history.replaceState(null, "", location.pathname);
  } else {
    try { kioskKey = localStorage.getItem("kioskKey") || ""; } catch { /* private mode */ }
  }

  setUpSound({ page: "kiosk", mount: $("#soundSlot") });
  showNowPlaying($("#nowPlaying"));
  startMusic({ upbeat: true }); // carols the whole time; they start on the first guest's tap
  resultFlip = makeFlip($("#rFlip"), { interactive: true });
  config = await applyBranding();
  setUpVoice();
  showAsk();

  $("#wishForm").addEventListener("submit", (e) => { e.preventDefault(); makeWish(); });
  $("#wishText").addEventListener("input", syncSend);
  $("#wishText").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); makeWish(); }
  });
  for (const id of ["#againBtn", "#naughtyBtn", "#oopsBtn"]) {
    $(id).addEventListener("click", () => { sfx("tap"); showAsk(); });
  }
  addEventListener("pointerdown", bumpIdle, { passive: true });
  addEventListener("keydown", bumpIdle, { passive: true });
}

function show(id) {
  for (const s of $$(".screen")) s.classList.toggle("hidden", s.id !== id);
}

function showAsk() {
  stopListening();
  pictureWatch?.abort();
  clearTimeout(answerTimer);
  show("ask");
  $("#wishText").value = "";
  $("#sendBtn").disabled = false;
  syncSend();
  const picks = [...IDEAS].sort(() => Math.random() - 0.5).slice(0, 6);
  $("#chips").innerHTML = picks.map((i) => `<button type="button" class="chip">${esc(i)}</button>`).join("");
  for (const chip of $$("#chips .chip")) {
    chip.addEventListener("click", () => { sfx("tap"); $("#wishText").value = chip.textContent; syncSend(); $("#wishText").focus(); });
  }
  setIdle(ASK_IDLE_SECONDS, showAsk);
}

/** The send button only lights up once there's a wish in the box (it still nudges the guest if tapped while empty). */
function syncSend() {
  $("#sendBtn").classList.toggle("ready", $("#wishText").value.trim().length >= 3);
}

async function makeWish() {
  const text = $("#wishText").value.trim();
  if (text.length < 3) {
    $("#wishText").focus();
    $("#wishText").placeholder = "Type a work task here first!";
    sfx("oops");
    return;
  }
  stopListening();
  clearIdle();
  $("#sendBtn").disabled = true;
  $("#wishEcho").textContent = `“I wish AI would ${text}”`;
  show("working");
  sfx("send");
  const stopWorking = animateWorking();

  try {
    const res = await api("/api/wishes", {
      method: "POST",
      body: { text },
      headers: kioskKey ? { "X-Kiosk-Key": kioskKey } : {},
    });
    stopWorking();
    if (!res.wish.appropriate) {
      show("naughty");
      sfx("naughty");
      setIdle(30, showAsk);
      return;
    }
    showResult(res.wish);
  } catch (err) {
    stopWorking();
    $("#oopsMsg").textContent = err.status === 401
      ? "This kiosk isn't unlocked yet. Ask a staff member to open it with the kiosk link."
      : err.status === 429
        ? "The elves need a quick cocoa break. Try again in a minute!"
        : "The elves hit a snag. Please try again.";
    show("oops");
    sfx("oops");
    setIdle(30, showAsk);
  }
}

function shuffle(list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// Shared across wishes, so the next guest picks up where the last one left off and no line repeats until all have shown.
let workingQueue = [];
let slowQueue = [];

function animateWorking() {
  const start = performance.now();
  $("#machine").innerHTML = thinkingMachine(); // fresh each time, so its belt starts empty and its lights differ
  const message = $("#workingMsg");
  const say = (text) => {
    message.textContent = text;
    message.classList.remove("fresh");
    void message.offsetWidth; // restart the fade-in
    message.classList.add("fresh");
  };
  say(WORKING_OPENERS[Math.floor(Math.random() * WORKING_OPENERS.length)]);
  $("#progressBar").style.width = "4%";
  const lines = setInterval(() => {
    const waited = (performance.now() - start) / 1000;
    if (waited > WORKING_SLOW_AFTER_SECONDS) {
      if (slowQueue.length === 0) slowQueue = shuffle(WORKING_SLOW);
      say(slowQueue.shift());
    } else {
      if (workingQueue.length === 0) workingQueue = shuffle(WORKING_LINES);
      say(workingQueue.shift());
    }
  }, WORKING_LINE_SECONDS * 1000);
  // Fills quickly at first and slows down; never quite reaches the end on its own.
  const bar = setInterval(() => {
    const t = (performance.now() - start) / 1000;
    $("#progressBar").style.width = `${Math.min(96, 100 * (1 - Math.exp(-t / 9)))}%`;
  }, 250);
  return () => {
    clearInterval(lines);
    clearInterval(bar);
    $("#progressBar").style.width = "100%";
  };
}

function showResult(wish) {
  $("#rEyebrow").textContent = `Wish #${wish.number} granted!`;
  $("#rWish").innerHTML = `<span class="hand">I wish AI would</span> ${esc(wish.text)}`;
  resultFlip.reset(wish);
  resultFlip.front.innerHTML = renderBlueprint(wish, { company: config.companyName, mark: config.glyphUrl });
  showAnswer(wish);
  $("#rQr").src = `/qr/${encodeURIComponent(wish.id)}.svg`;
  show("result");
  sfx("fanfare");
  startMachine((wish.blueprint?.modules ?? []).map((m) => m.kind), resultFlip.front.querySelector("svg"), { delay: 1 });
  setIdle(RESULT_IDLE_SECONDS, showAsk, true);
  if (wish.pictureUrl) resultFlip.show(wish.pictureUrl, { turnOver: false, find: wish.pictureFind });
  else if (wish.picturePending) showPictureWhenPainted(wish.id);
}

/** The elves paint the machine in the background; turn the card over to the picture when it's ready. */
async function showPictureWhenPainted(id) {
  pictureWatch?.abort();
  const watch = (pictureWatch = new AbortController());
  const painted = await waitForPicture(id, { signal: watch.signal });
  if (watch.signal.aborted) return;
  if (painted) await takeTurn();
  if (watch.signal.aborted) return;
  if (painted && await resultFlip.show(painted.pictureUrl, { sound: true, find: painted.pictureFind })) bumpIdle();
  else resultFlip.none();
}

/**
 * The "how AI could really do this" card: the at-a-glance version (three icon beats and the hours) first, then after
 * a few seconds, or a tap, it turns over to the details. Wishes from before the summary existed show the details.
 */
function showAnswer(wish) {
  const host = $("#rPractical");
  clearTimeout(answerTimer);
  const mine = ++answerGeneration;
  if (!hasGlance(wish)) {
    host.className = "practical r-practical";
    host.innerHTML = practicalHtml(wish);
    return;
  }
  host.className = "r-practical answer-flip"; // not .flip: the kiosk sizes that class for the blueprint card
  host.innerHTML = `
    <div class="flip-inner">
      <div class="practical flip-back">
        <button type="button" class="g-back">↺ Quick version</button>
        ${practicalHtml(wish)}
      </div>
      <div class="practical flip-front glance-face">
        ${glanceHtml(wish)}
        <span class="g-more">👆 Tap to see how it works</span>
      </div>
    </div>`;
  const front = host.querySelector(".flip-front");
  const back = host.querySelector(".flip-back");
  const turn = (toDetails) => {
    clearTimeout(answerTimer);
    host.classList.toggle("flipped", toDetails);
    front.inert = toDetails;
    back.inert = !toDetails;
    if (!toDetails) back.scrollTop = 0;
  };
  turn(false);
  countUpHours(host.querySelector(".g-count"), wish.practical.hoursSavedPerYear, mine);
  front.addEventListener("click", () => { sfx("tap"); turn(true); });
  back.querySelector(".g-back").addEventListener("click", () => { sfx("tap"); turn(false); });
  answerTimer = setTimeout(async () => {
    await takeTurn();
    if (mine === answerGeneration && !host.classList.contains("flipped")) turn(true);
  }, GLANCE_SECONDS * 1000);
}

/** The hours on the ribbon count up from zero as the ribbon pops in (its CSS delay), then settle on the estimate. */
function countUpHours(el, hours, mine) {
  if (!el || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  el.textContent = "0";
  el.dataset.value = 0;
  setTimeout(() => { if (mine === answerGeneration) countTo(el, Math.round(hours), { duration: 1300 }); }, HOURS_COUNT_DELAY_MS);
}

/** Waits until neither card on the result screen has just turned over by itself, so the two never flip at once. */
async function takeTurn() {
  for (let wait; (wait = lastTurn + TURN_GAP_MS - performance.now()) > 0;) await new Promise((r) => setTimeout(r, wait));
  lastTurn = performance.now();
}

// ---- Idle handling -------------------------------------------------------

function setIdle(seconds, onIdle, showCountdown = false) {
  clearIdle();
  idleSeconds = seconds;
  idleDeadline = Date.now() + seconds * 1000;
  idleTimer = setInterval(() => {
    const left = Math.ceil((idleDeadline - Date.now()) / 1000);
    if (showCountdown) $("#resetMsg").textContent = left <= 20 ? `Starting over in ${left}s… tap to stay` : "";
    if (left <= 0) { clearIdle(); onIdle(); }
  }, 500);
}

function clearIdle() {
  clearInterval(idleTimer);
  idleTimer = 0;
  $("#resetMsg").textContent = "";
}

function bumpIdle() {
  if (idleTimer) idleDeadline = Date.now() + idleSeconds * 1000;
}

// ---- Voice input (Chrome/Edge/Safari, needs HTTPS or localhost) ----------

function setUpVoice() {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition || !window.isSecureContext) return;
  const mic = $("#micBtn");
  mic.classList.remove("hidden");
  mic.addEventListener("click", () => (recognition ? stopListening() : startListening(Recognition)));
}

function startListening(Recognition) {
  const box = $("#wishText");
  const before = box.value ? box.value.trim() + " " : "";
  recognition = new Recognition();
  recognition.lang = "en-US";
  recognition.interimResults = true;
  recognition.continuous = false;
  recognition.onresult = (e) => {
    const said = [...e.results].map((r) => r[0].transcript).join(" ");
    box.value = (before + said.replace(/^\s*i wish (ai|it) would\s*/i, "")).trim();
    syncSend();
  };
  recognition.onend = stopListening;
  recognition.onerror = stopListening;
  recognition.start();
  sfx("micOn");
  hushMusic(true); // so the carols don't end up in the wish
  $("#micBtn").classList.add("listening");
}

function stopListening() {
  if (recognition) {
    const r = recognition;
    recognition = null;
    try { r.stop(); } catch { /* already stopped */ }
    sfx("micOff");
    hushMusic(false);
  }
  $("#micBtn").classList.remove("listening");
}
