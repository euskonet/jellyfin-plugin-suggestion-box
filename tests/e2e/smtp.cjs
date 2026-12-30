/* A tiny mail server: implicit TLS on one port, STARTTLS on another. Keeps what it receives. */
const net = require('net');
const tls = require('tls');

exports.USER = 'box@example.com';
exports.PASSWORD = 'smtp-Secret-ñ-1';

exports.start = function (cert, ports) {
    const state = { messages: [], reject: false, servers: [] };

    function session(socket, secure) {
        let buffer = '';
        let data = null;
        let authed = false;
        let login = null;
        const reply = line => socket.write(line + '\r\n');
        const check = (user, password) => {
            authed = user === exports.USER && password === exports.PASSWORD;
            reply(authed ? '235 ok' : '535 5.7.8 Bad user name or password');
        };
        const decode = text => Buffer.from(text, 'base64').toString();

        function onLine(line) {
            if (data !== null) {
                if (line === '.') {
                    state.messages.push(data);
                    data = null;
                    reply('250 queued');
                } else {
                    data += line + '\n';
                }
                return;
            }
            if (login) {
                login.push(decode(line));
                if (login.length === 2) {
                    check(...login);
                    login = null;
                } else {
                    reply('334 UGFzc3dvcmQ6');
                }
                return;
            }
            const [verb, ...rest] = line.split(' ');
            switch (verb.toUpperCase()) {
                case 'EHLO':
                    reply('250-test');
                    reply(secure ? '250 AUTH PLAIN LOGIN' : '250 STARTTLS');
                    break;
                case 'STARTTLS': {
                    reply('220 go');
                    socket.removeAllListeners('data');
                    const upgraded = new tls.TLSSocket(socket, { isServer: true, ...cert });
                    session(upgraded, true);
                    break;
                }
                case 'AUTH':
                    if (rest[0] === 'PLAIN') {
                        check(...decode(rest[1]).split('\0').slice(1));
                    } else {
                        login = rest[1] ? [decode(rest[1])] : [];
                        reply(rest[1] ? '334 UGFzc3dvcmQ6' : '334 VXNlcm5hbWU6');
                    }
                    break;
                case 'MAIL':
                    reply(!authed ? '530 sign in first' : state.reject ? '451 mailbox on fire' : '250 ok');
                    break;
                case 'DATA':
                    data = '';
                    reply('354 go');
                    break;
                case 'QUIT':
                    reply('221 bye');
                    socket.end();
                    break;
                default:
                    reply('250 ok');
            }
        }

        socket.on('data', chunk => {
            buffer += chunk;
            for (let end; (end = buffer.indexOf('\r\n')) >= 0;) {
                const line = buffer.slice(0, end);
                buffer = buffer.slice(end + 2);
                onLine(line);
            }
        });
        socket.on('error', () => {});
    }

    const greet = secure => socket => {
        session(socket, secure);
        socket.write('220 test\r\n');
    };
    state.servers.push(
        tls.createServer(cert, greet(true)).listen(ports.tls),
        net.createServer(greet(false)).listen(ports.startTls));
    state.stop = () => state.servers.forEach(server => server.close());
    return state;
};
