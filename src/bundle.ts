import { humanizeBytes } from "./utils";
import { createBridge, CustomWindow } from "./bridge";
import { Check, explainCheck } from "./check";

const showCheck = (check: Check) => {
  const { host } = new URL(check.url);
  const item = document.createElement("li");
  item.textContent = `${host}: ${explainCheck(check)} `;
  if (!check.websocket && !check.http) {
    const link = document.createElement("a");
    link.href = check.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = `Open ${host}`;
    item.append(link);
  }
  return item;
};

// find out what the network lets through, if connections fail
const offerCheck = () => {
  const { bridgeMeta } = window as CustomWindow;
  const areaEl = document.querySelector<HTMLElement>(".tunnel-check");
  const buttonEl = document.querySelector<HTMLButtonElement>(".check-btn");
  const resultsEl = document.querySelector(".check-results");
  if (!areaEl || !buttonEl || !resultsEl) return;
  setInterval(() => {
    if (areaEl.hidden === !bridgeMeta.problem) return;
    areaEl.hidden = !bridgeMeta.problem;
    resultsEl.replaceChildren();
  }, 500);
  buttonEl.onclick = async () => {
    buttonEl.disabled = true;
    buttonEl.textContent = "Checking...";
    resultsEl.replaceChildren();
    const checks = await bridgeMeta.check();
    resultsEl.replaceChildren(...checks.map(showCheck));
    buttonEl.disabled = false;
    buttonEl.textContent = "Check again";
  };
};

// auto update page info
const autoUpdatePageInfo = () => {
  const bridgeMeta = (window as CustomWindow).bridgeMeta;

  // update tunnel status
  const statusEl = document.querySelector(".tunnel-status .value");
  let lastStatus = "";
  setInterval(() => {
    if (statusEl && lastStatus !== bridgeMeta.status) {
      lastStatus = bridgeMeta.status;
      statusEl.innerHTML = lastStatus;
    }
  }, 500);

  // tell why connections fail
  const problemEl = document.querySelector<HTMLElement>(".tunnel-problem");
  setInterval(() => {
    if (!problemEl || problemEl.textContent === bridgeMeta.problem) return;
    problemEl.textContent = bridgeMeta.problem;
    problemEl.hidden = !bridgeMeta.problem;
  }, 500);

  // update tunnel statics
  const sendEl = document.querySelector(".tunnel-send .value");
  const recvEl = document.querySelector(".tunnel-recv .value");
  const sendSpeedEl = document.querySelector(".tunnel-send-speed");
  const recvSpeedEl = document.querySelector(".tunnel-recv-speed");
  let lastSend = 0;
  let lastRecv = 0;
  let lastSendSpeed = 0;
  let lastRecvSpeed = 0;
  setInterval(() => {
    if (sendEl) {
      let speed = bridgeMeta.statics.send - lastSend;
      speed = speed > 0 ? speed : 0;
      if (lastSend !== bridgeMeta.statics.send || lastSendSpeed !== speed) {
        lastSend = bridgeMeta.statics.send;
        lastSendSpeed = speed;
        sendEl.innerHTML = humanizeBytes(lastSend);
        if (sendSpeedEl) sendSpeedEl.innerHTML = humanizeBytes(speed);
      }
    }
    if (recvEl) {
      let speed = bridgeMeta.statics.recv - lastRecv;
      speed = speed > 0 ? speed : 0;
      if (lastRecv !== bridgeMeta.statics.recv || lastRecvSpeed !== speed) {
        lastRecv = bridgeMeta.statics.recv;
        lastRecvSpeed = speed;
        recvEl.innerHTML = humanizeBytes(lastRecv);
        if (recvSpeedEl) recvSpeedEl.innerHTML = humanizeBytes(speed);
      }
    }
  }, 1000);
};

// initialize bridge
const initBridge = () => {
  // only ever the client that served this page: an address from elsewhere, such
  // as the URL, would let a link hand over control of the bridge
  const { protocol, host } = window.location;
  // a page served over https, by a proxy, may only open encrypted connections
  createBridge(`${protocol === "https:" ? "wss" : "ws"}://${host}`);
};

initBridge();
autoUpdatePageInfo();
offerCheck();
