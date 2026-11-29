const { spawn } = require('child_process');
const path = require('path');

const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const userDataDir = path.join(process.env.TEMP, 'fresh_chrome_' + Date.now());

async function run() {
    const chrome = spawn(chromePath, [
        '--headless=new',
        '--remote-debugging-port=9222',
        `--user-data-dir=${userDataDir}`,
        '--disable-gpu',
        '--no-first-run',
        '--disable-extensions',
        'http://localhost:5000/login.html'
    ]);

    await new Promise(r => setTimeout(r, 2000));
    const listRes = await fetch('http://127.0.0.1:9222/json/list');
    const pages = await listRes.json();
    const loginPage = pages.find(p => p.url.includes('login.html'));
    const ws = new globalThis.WebSocket(loginPage.webSocketDebuggerUrl);
    await new Promise((resolve) => { ws.onopen = resolve; });

    let id = 1;
    const callbacks = new Map();
    ws.onmessage = (event) => {
        const msg = JSON.parse(event.data);
        if (msg.id && callbacks.has(msg.id)) {
            const cb = callbacks.get(msg.id);
            callbacks.delete(msg.id);
            if (msg.error) cb.reject(msg.error);
            else cb.resolve(msg.result);
        }
    };

    function sendCommand(method, params = {}) {
        return new Promise((resolve, reject) => {
            const currentId = id++;
            callbacks.set(currentId, { resolve, reject });
            ws.send(JSON.stringify({ id: currentId, method, params }));
        });
    }

    await sendCommand('Page.enable');
    await sendCommand('Runtime.enable');
    await sendCommand('Network.enable');

    const networkEvents = [];
    ws.onmessage = (event) => {
        const msg = JSON.parse(event.data);
        if (msg.method === 'Network.responseReceived') {
            networkEvents.push({
                url: msg.params.response.url,
                headers: msg.params.response.headers
            });
        }
    };

    await sendCommand('Page.navigate', { url: 'http://localhost:5000/login.html' });
    await new Promise(r => setTimeout(r, 3000));

    const htmlRes = networkEvents.find(e => e.url.includes('login.html'));
    console.log('Login.html response headers in Chrome:');
    if (htmlRes) {
        console.log('CSP:', htmlRes.headers['content-security-policy'] || htmlRes.headers['Content-Security-Policy']);
    } else {
        console.log('login.html response not captured in network events');
    }

    ws.close();
    chrome.kill();
}
run().catch(console.error);