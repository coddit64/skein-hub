import { createConnection } from 'node:net';

const socket = createConnection(process.env.SKEIN_SOCKET);
let buffer = '';

socket.on('connect', () => {
  socket.write(
    `${JSON.stringify({
      op: 'delegate',
      token: process.env.SKEIN_TASK_TOKEN,
      targetHost: 'server2',
      agent: null,
      project: 'app',
      prompt: 'summarize',
    })}\n`,
  );
});

socket.on('data', (chunk) => {
  buffer += chunk.toString('utf8');
  const index = buffer.indexOf('\n');
  if (index === -1) return;
  const response = JSON.parse(buffer.slice(0, index));
  console.log(
    JSON.stringify({
      text: response.ok ? response.text : `error: ${response.error}`,
      final: true,
    }),
  );
  socket.end();
});
