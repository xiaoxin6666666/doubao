














'use strict';

const net = require('net');
const http = require('http');


function parseProxy(url) {
  const s = String(url || '').trim();
  const m = /^([a-z0-9]+):\/\/(?:([^:@/]*)(?::([^@/]*))?@)?([^:/]+)(?::(\d+))?/i.exec(s);
  if (!m) return null;
  return {
    proto: String(m[1] || 'http').toLowerCase(),
    user: decodeURIComponent(m[2] || ''),
    pass: decodeURIComponent(m[3] || ''),
    host: m[4],
    port: Number(m[5]) || (String(m[1]).toLowerCase().indexOf('socks') === 0 ? 1080 : 8080)
  };
}


function connectSocks5(up, targetHost, targetPort, cb) {
  const sock = net.connect(up.port, up.host);
  let stage = 0;
  let buf = Buffer.alloc(0);

  const done = (err, s) => {
    sock.removeAllListeners('data');
    sock.removeAllListeners('error');
    sock.removeAllListeners('connect');
    if (err) { try { sock.destroy(); } catch (e) { } return cb(err); }
    cb(null, s);
  };

  sock.on('error', e => done(e));
  sock.on('connect', () => {
    
    const methods = up.user ? Buffer.from([0x05, 0x02, 0x00, 0x02]) : Buffer.from([0x05, 0x01, 0x00]);
    sock.write(methods);
    stage = 1;
  });

  sock.on('data', chunk => {
    buf = Buffer.concat([buf, chunk]);
    if (stage === 1) {
      if (buf.length < 2) return;
      const method = buf[1];
      buf = buf.slice(2);
      if (method === 0x02) {
        const u = Buffer.from(up.user, 'utf8');
        const p = Buffer.from(up.pass, 'utf8');
        const pkt = Buffer.concat([Buffer.from([0x01, u.length]), u, Buffer.from([p.length]), p]);
        sock.write(pkt);
        stage = 2;
      } else if (method === 0x00) {
        
        stage = 2;
        sendConnect();
      } else {
        return done(new Error('socks5 认证方式不被接受'));
      }
      return;
    }
    if (stage === 2) {
      if (buf.length < 2) return;
      if (buf[1] !== 0x00) return done(new Error('socks5 账号密码错误'));
      buf = buf.slice(2);
      sendConnect();
      stage = 3;
      return;
    }
    if (stage === 3) {
      if (buf.length < 4) return;
      const rep = buf[1];
      if (rep !== 0x00) return done(new Error('socks5 连接被拒（code=' + rep + '）'));
      
      const atyp = buf[3];
      let need = 0;
      if (atyp === 0x01) need = 4 + 2;
      else if (atyp === 0x03) need = 1 + buf[4] + 2;
      else if (atyp === 0x04) need = 16 + 2;
      if (buf.length < 4 + need) return;
      const rest = buf.slice(4 + need);
      if (rest.length) { try { sock.unshift(rest); } catch (e) { } }
      stage = 4;
      return done(null, sock);
    }
  });

  function sendConnect() {
    const hostBuf = Buffer.from(targetHost, 'utf8');
    const portBuf = Buffer.alloc(2);
    portBuf.writeUInt16BE(targetPort, 0);
    sock.write(Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x03, hostBuf.length]), hostBuf, portBuf]));
  }
}


function connectHttpProxy(up, targetHost, targetPort, cb) {
  const sock = net.connect(up.port, up.host);
  let buf = '';
  sock.on('error', e => cb(e));
  sock.on('connect', () => {
    let head = 'CONNECT ' + targetHost + ':' + targetPort + ' HTTP/1.1\r\nHost: ' + targetHost + ':' + targetPort + '\r\n';
    if (up.user) {
      const auth = Buffer.from(up.user + ':' + up.pass, 'utf8').toString('base64');
      head += 'Proxy-Authorization: Basic ' + auth + '\r\n';
    }
    sock.write(head + '\r\n');
  });
  sock.on('data', function onData(chunk) {
    buf += chunk.toString('latin1');
    const idx = buf.indexOf('\r\n\r\n');
    if (idx < 0) return;
    sock.removeListener('data', onData);
    const first = buf.split('\r\n')[0];
    if (!/^HTTP\/1\.[01] 200/.test(first)) { sock.destroy(); return cb(new Error('上游代理拒绝：' + first)); }
    const rest = Buffer.from(buf.slice(idx + 4), 'latin1');
    if (rest.length) { try { sock.unshift(rest); } catch (e) { } }
    cb(null, sock);
  });
}






function startBridge(upstreamUrl) {
  const up = parseProxy(upstreamUrl);
  return new Promise((resolve, reject) => {
    if (!up) return reject(new Error('代理地址无法解析：' + upstreamUrl));
    const server = http.createServer((req, res) => {
      res.writeHead(501, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('proxy bridge: only CONNECT supported');
    });
    const stats = { total: 0, ok: 0, fail: 0, lastError: '' };

    server.on('connect', (req, clientSock, head) => {
      stats.total += 1;
      const [host, portStr] = String(req.url || '').split(':');
      const port = Number(portStr) || 443;
      const onUp = (err, upSock) => {
        if (err) {
          stats.fail += 1;
          stats.lastError = String(err.message || err);
          try { clientSock.write('HTTP/1.1 502 Bad Gateway\r\n\r\n'); } catch (e) { }
          try { clientSock.destroy(); } catch (e) { }
          return;
        }
        stats.ok += 1;
        try { clientSock.write('HTTP/1.1 200 Connection Established\r\n\r\n'); } catch (e) { }
        if (head && head.length) { try { upSock.write(head); } catch (e) { } }
        upSock.on('error', () => { try { clientSock.destroy(); } catch (e) { } });
        clientSock.on('error', () => { try { upSock.destroy(); } catch (e) { } });
        upSock.pipe(clientSock);
        clientSock.pipe(upSock);
      };
      if (up.proto.indexOf('socks') === 0) connectSocks5(up, host, port, onUp);
      else connectHttpProxy(up, host, port, onUp);
    });

    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({
        port,
        upstream: up,
        stats,
        close: () => new Promise(r => { try { server.close(() => r()); } catch (e) { r(); } })
      });
    });
  });
}

module.exports = { startBridge, parseProxy };
