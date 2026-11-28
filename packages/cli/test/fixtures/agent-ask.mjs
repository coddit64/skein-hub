import { createConnection } from 'node:net';

const socket = createConnection(process.env.SKEIN_SOCKET);
let buffer = '';

socket.on('connect', () => {
  socket.write(
    `${JSON.stringify({
      op: 'question',
      token: process.env.SKEIN_TASK_TOKEN,
      prompt: 'Need approval?',
    })}\n`,
  );
});

socket.on('data', (chunk) => {
  buffer += chunk.toString('utf8');
  const index = buffer.indexOf('\n');
  if (index === -1) return;
  const response = JSON.parse(buffer.slice(0, index));
  console.log(JSON.stringify({ text: response.answer ?? 'no answer', final: true }));
  socket.end();
});
