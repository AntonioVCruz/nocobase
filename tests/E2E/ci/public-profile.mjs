// Read the same public Meteor method exposed by the signed-out suite page. No token is sent.
export function publicProfile(suite) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket('wss://app.testrigor.com/websocket');
    const finish = (error, app) => {
      clearTimeout(timer);
      socket.close();
      if (error) reject(error);
      else resolve(app);
    };
    const timer = setTimeout(
      () => finish(new Error('Public suite profile unavailable')),
      20000,
    );
    socket.addEventListener('error', () =>
      finish(new Error('Public suite connection failed')),
    );
    socket.addEventListener('open', () =>
      socket.send(
        JSON.stringify({ msg: 'connect', version: '1', support: ['1'] }),
      ),
    );
    socket.addEventListener('message', (event) => {
      try {
        const message = JSON.parse(event.data);
        if (message.msg === 'ping')
          socket.send(JSON.stringify({ msg: 'pong', id: message.id }));
        if (message.msg === 'connected')
          socket.send(
            JSON.stringify({
              msg: 'method',
              method: 'public.applicationWithId',
              params: [suite],
              id: 'profile',
            }),
          );
        if (message.msg === 'result' && message.id === 'profile') {
          finish(
            message.error ? new Error('Public suite read denied') : null,
            message.result,
          );
        }
      } catch {
        finish(new Error('Unrecognized public profile response'));
      }
    });
  });
}
