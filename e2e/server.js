// A fake Chatwoot server. The app talks to APP_PORT (HTTPS and WSS, like a real server).
// The flows talk to CONTROL_PORT to change how the server behaves and to ask what it received.
const { createHash } = require('crypto');
const { execFileSync } = require('child_process');
const { readFileSync, writeFileSync } = require('fs');
const http = require('http');
const https = require('https');
const path = require('path');
const { PHOTOS, describePhoto } = require('./photos');

const cache = path.join(__dirname, '.cache');
const APP_PORT = 3999;
const CONTROL_PORT = 3998;
const PHONE_FONT_SCALE = 1.15;
const WAIT_TIMEOUT_MS = 20_000;
// Long enough for a duplicate of an expected message to arrive.
const SENT_SETTLE_MS = 1500;
// Chatwoot announces a message before its file reaches the storage.
const STORAGE_DELAY_MS = 2000;

const seconds = () => Math.floor(Date.now() / 1000);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const waitUntil = async isReady => {
  const deadline = Date.now() + WAIT_TIMEOUT_MS;
  while (!isReady() && Date.now() < deadline) await sleep(50);
  return isReady();
};

const user = {
  id: 1,
  uid: 'agente@example.com',
  email: 'agente@example.com',
  name: 'Agente Teste',
  available_name: 'Agente Teste',
  display_name: 'Agente Teste',
  account_id: 1,
  role: 'administrator',
  access_token: 'token',
  pubsub_token: 'pubsub',
  avatar_url: '',
  provider: 'email',
  confirmed: true,
  ui_settings: {},
  accounts: [
    {
      id: 1,
      name: 'Conta Teste',
      status: 'active',
      role: 'administrator',
      permissions: ['administrator'],
      availability: 'online',
      availability_status: 'online',
      auto_offline: true,
      active_at: new Date().toISOString(),
    },
  ],
};

const inbox = {
  id: 1,
  name: 'WhatsApp Teste',
  channel_type: 'Channel::Whatsapp',
  provider: 'whatsapp_cloud',
  channel_id: 1,
  phone_number: '+5500000000000',
  avatar_url: '',
  greeting_enabled: false,
  working_hours_enabled: false,
  medium: null,
};

// Names and texts with letters that hang below the line, which is where clipping shows first.
const people = {
  1: { name: 'Ana Cliente', lastMessage: 'Oi, pode checar o preço?' },
  // Outside the 24-hour window.
  2: { name: 'Bruno Cliente', lastMessage: 'Obrigado, fico aguardando' },
  3: {
    name: 'Jaqueline Gonçalves de Queiroz Junqueira',
    lastMessage: 'Segue o endereço: Praça Engenheiro Joaquim Guimarães, perto do colégio',
  },
};

const contact = id => ({
  id: 100 + id,
  name: people[id].name,
  thumbnail: '',
  email: null,
  phone_number: `+550000000000${id}`,
  identifier: null,
  additional_attributes: {},
  custom_attributes: {},
  availability_status: 'offline',
  type: 'contact',
});

const createMessage = ({ conversationId, ...fields }) => ({
  content: null,
  inbox_id: 1,
  conversation_id: conversationId,
  message_type: 1,
  content_type: 'text',
  status: 'sent',
  content_attributes: {},
  created_at: seconds(),
  private: false,
  source_id: null,
  sender: { ...user, type: 'user' },
  attachments: [],
  ...fields,
});

const createHistory = conversationId => {
  const count = 15;
  return Array.from({ length: count }, (_, index) => {
    const isIncoming = index % 2 === 0;
    return createMessage({
      conversationId,
      id: conversationId * 100 + index,
      content:
        index === count - 1 ? people[conversationId].lastMessage : `Mensagem antiga ${index + 1}`,
      message_type: isIncoming ? 0 : 1,
      created_at: seconds() - 3600 + index * 60,
      ...(isIncoming && { sender: contact(conversationId) }),
    });
  });
};

const createState = () => ({
  mode: 'ok', // for sent messages: ok, fail (HTTP 500) or hang (no answer)
  droppedSend: 0, // the connection drops on this sent message, counting from 1
  sendDelay: 0, // milliseconds until a sent message is answered
  readDelay: 0, // milliseconds until a request for data is answered
  pendingReads: 0,
  canReplyToBruno: false,
  socketDelay: 8, // milliseconds from that answer to the same message in the socket
  nextId: 2000,
  messages: { 1: createHistory(1), 2: createHistory(2), 3: createHistory(3) },
  sent: [],
  uploads: new Map(),
  nextSignature: 1,
  missedAddresses: new Set(),
  shownUploads: new Set(),
});

let state = createState();
// Off, the server is out of reach for the app, but not for the flows.
let isServerOn = true;

const conversation = id => {
  const lastMessage = state.messages[id].at(-1);
  return {
    id,
    account_id: 1,
    uuid: `uuid-${id}`,
    inbox_id: 1,
    status: 'open',
    can_reply: id !== 2 || state.canReplyToBruno,
    muted: false,
    snoozed_until: null,
    unread_count: id === 3 ? 12 : 0,
    priority: id === 3 ? 'urgent' : null,
    labels: id === 3 ? ['orçamento', 'urgência'] : [],
    additional_attributes: {},
    custom_attributes: {},
    created_at: seconds() - 7200,
    updated_at: seconds(),
    timestamp: lastMessage.created_at,
    last_activity_at: lastMessage.created_at,
    contact_last_seen_at: 0,
    agent_last_seen_at: 0,
    assignee_last_seen_at: 0,
    first_reply_created_at: 0,
    waiting_since: 0,
    sla_policy_id: null,
    meta: {
      sender: contact(id),
      channel: 'Channel::Whatsapp',
      assignee: user,
      team: null,
      hmac_verified: false,
    },
    messages: [lastMessage],
    last_non_activity_message: lastMessage,
  };
};

// Action Cable over WebSocket

const sockets = new Set();

const sendFrame = (socket, data) => {
  const body = Buffer.from(JSON.stringify(data));
  const header =
    body.length < 126
      ? Buffer.from([0x81, body.length])
      : Buffer.from([0x81, 126, body.length >> 8, body.length & 0xff]);
  if (socket.writable) socket.write(Buffer.concat([header, body]));
};

const broadcast = (event, message) => {
  const { last_activity_at, unread_count } = conversation(message.conversation_id);
  const data = {
    ...message,
    account_id: 1,
    conversation: { assignee_id: user.id, last_activity_at, unread_count },
  };
  sockets.forEach(socket =>
    sendFrame(socket, { identifier: socket.identifier, message: { event, data } }),
  );
};

/** Splits the received bytes into text frames. Returns the frames and the bytes still incomplete. */
const readFrames = buffer => {
  const frames = [];
  let rest = buffer;
  while (rest.length >= 2) {
    const opcode = rest[0] & 0x0f;
    const isLong = (rest[1] & 0x7f) === 126;
    const maskStart = isLong ? 4 : 2;
    if (rest.length < maskStart + 4) break;
    const length = isLong ? rest.readUInt16BE(2) : rest[1] & 0x7f;
    const start = maskStart + 4;
    if (rest.length < start + length) break;
    const mask = rest.subarray(maskStart, start);
    const body = Buffer.from(rest.subarray(start, start + length)).map((b, i) => b ^ mask[i % 4]);
    if (opcode === 1) frames.push(JSON.parse(body.toString()));
    rest = rest.subarray(start + length);
  }
  return { frames, rest };
};

const openSocket = (request, socket) => {
  const accept = createHash('sha1')
    .update(`${request.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
    .digest('base64');
  socket.write(
    [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      ...(request.headers['sec-websocket-protocol']
        ? ['Sec-WebSocket-Protocol: actioncable-v1-json']
        : []),
      '\r\n',
    ].join('\r\n'),
  );
  sendFrame(socket, { type: 'welcome' });
  const ping = setInterval(() => sendFrame(socket, { type: 'ping', message: seconds() }), 3000);

  let buffer = Buffer.alloc(0);
  socket.on('data', chunk => {
    const { frames, rest } = readFrames(Buffer.concat([buffer, chunk]));
    buffer = rest;
    frames
      .filter(({ command }) => command === 'subscribe')
      .forEach(({ identifier }) => {
        socket.identifier = identifier;
        sockets.add(socket);
        sendFrame(socket, { identifier, type: 'confirm_subscription' });
      });
  });
  socket.on('error', () => socket.destroy());
  socket.on('close', () => {
    clearInterval(ping);
    sockets.delete(socket);
  });
};

// Chatwoot API

const readBody = async request => Buffer.concat(await Array.fromAsync(request));

const readMessage = async request => {
  const body = await readBody(request);
  const type = request.headers['content-type'] ?? '';
  if (!type.startsWith('multipart/form-data')) return { ...JSON.parse(body), files: [] };
  const form = await new Response(body, { headers: { 'content-type': type } }).formData();
  const files = await Promise.all(
    form.getAll('attachments[]').map(async file => ({
      name: file.name,
      type: file.type,
      bytes: Buffer.from(await file.arrayBuffer()),
    })),
  );
  return { ...Object.fromEntries(form), files };
};

const isTrue = value => value === true || value === 'true';

const confirmMessage = message => {
  const { socketDelay } = state;
  const source_id = `wamid.${message.id}`;
  setTimeout(() => broadcast('message.created', message), socketDelay);
  setTimeout(() => broadcast('message.updated', { ...message, source_id }), socketDelay * 2);
  setTimeout(
    () => broadcast('message.updated', { ...message, source_id, status: 'delivered' }),
    1200,
  );
};

const createAttachment = (file, messageId, index = 0) => {
  const id = messageId * 10 + index;
  state.uploads.set(String(id), file);
  const url = `https://localhost:${APP_PORT}/uploads/${id}/${file.name}`;
  const kind = file.type.split('/')[0];
  return {
    id,
    message_id: messageId,
    account_id: 1,
    file_type: ['image', 'audio', 'video'].includes(kind) ? kind : 'file',
    content_type: file.type,
    extension: path.extname(file.name).slice(1),
    data_url: url,
    thumb_url: url,
    file_size: file.bytes.length,
  };
};

/** Every request gets a new address for a few minutes, as with S3. */
const redirectToStorage = pathname => ({
  status: 302,
  headers: {
    location: `https://localhost:${APP_PORT}${pathname.replace('uploads', 'storage')}?signature=${state.nextSignature++}`,
    'cache-control': 'max-age=300, private',
  },
  json: {},
});

/** An address that was used too early stays empty, as in the cache of a CDN. */
const readStorage = request => {
  const id = request.url.split('/')[2];
  const file = state.uploads.get(id);
  const isMissing = !file || Date.now() < file.storedAt || state.missedAddresses.has(request.url);
  if (isMissing) {
    state.missedAddresses.add(request.url);
    return { status: 404, json: {} };
  }
  // React Native asks for the size of a photo with "no-store". That request shows nothing.
  if (request.headers['cache-control'] !== 'no-store') state.shownUploads.add(id);
  return { file };
};

const receiveMessage = async (request, conversationId) => {
  const received = await readMessage(request);
  const { mode, sendDelay } = state;
  const isDropped = state.sent.length + 1 === state.droppedSend;
  state.sent.push({
    conversationId,
    text: received.content ?? '',
    isPrivate: isTrue(received.private),
    isVoice: isTrue(received.is_voice_message),
    files: received.files,
    isAccepted: mode === 'ok' && !isDropped,
  });
  if (isDropped) {
    request.socket.destroy();
    return undefined;
  }
  if (mode === 'hang') return undefined;
  await sleep(sendDelay);
  if (mode === 'fail') return { status: 500, json: { errors: ['Falha simulada'] } };

  const id = state.nextId++;
  const storedAt = Date.now() + STORAGE_DELAY_MS;
  const attachments = received.files.map((file, index) =>
    createAttachment({ ...file, storedAt }, id, index),
  );
  const message = createMessage({
    conversationId,
    id,
    content: received.content || null,
    echo_id: received.echo_id,
    private: isTrue(received.private),
    attachments,
  });
  state.messages[conversationId].push(message);
  confirmMessage(message);
  return { json: message };
};

/** The same limits as Chatwoot. */
const pageOfMessages = (conversationId, query) => {
  const before = Number(query.get('before') ?? Infinity);
  const after = Number(query.get('after') ?? 0);
  const messages = state.messages[conversationId];
  if (after && before < Infinity) {
    return messages.filter(({ id }) => id >= after && id < before).slice(0, 1000);
  }
  if (after) return messages.filter(({ id }) => id > after).slice(0, 100);
  return messages.filter(({ id }) => id < before).slice(-20);
};

const listMessages = (conversationId, query) => ({
  meta: {
    labels: [],
    additional_attributes: {},
    contact: contact(conversationId),
    assignee: user,
    agent_last_seen_at: 0,
    assignee_last_seen_at: 0,
  },
  payload: pageOfMessages(conversationId, query),
});

const labels = [
  { id: 1, title: 'orçamento', color: '#1F93FF', show_on_sidebar: true },
  { id: 2, title: 'urgência', color: '#E5484D', show_on_sidebar: true },
];

const counts = { mine_count: 3, unassigned_count: 0, assigned_count: 3, all_count: 3 };

const accountRoutes = [
  [
    /^conversations$/,
    (_, { query }) => {
      const isFirstPage = Number(query.get('page') ?? 1) === 1;
      return { data: { meta: counts, payload: isFirstPage ? [1, 2, 3].map(conversation) : [] } };
    },
  ],
  [/^conversations\/meta$/, () => ({ meta: counts })],
  [/^conversations\/(\d+)$/, ([, id]) => conversation(Number(id))],
  [/^conversations\/(\d+)\/messages$/, ([, id], { query }) => listMessages(Number(id), query)],
  [/^labels$/, () => ({ payload: labels })],
  [
    /^search\/messages$/,
    (_, { query }) => ({
      payload: {
        messages: Object.values(state.messages)
          .flat()
          .filter(({ content }) => content === query.get('q')),
      },
    }),
  ],
  [/^inboxes$/, () => ({ payload: [inbox] })],
  [
    /^notifications$/,
    () => ({ data: { meta: { unread_count: 0, count: 0, current_page: 1 }, payload: [] } }),
  ],
  [
    /^notification_settings$/,
    () => ({
      selected_email_flags: [],
      selected_push_flags: [],
      all_email_flags: [],
      all_push_flags: [],
    }),
  ],
  [/^assignable_agents$/, () => ({ payload: [user] })],
  [
    /^(agents|teams|canned_responses|custom_attribute|dashboard_apps|custom_filters)|participants$/,
    () => [],
  ],
  [/^$/, () => ({ id: 1, name: 'Conta Teste', features: {}, settings: {}, custom_attributes: {} })],
];

const answerApp = async request => {
  const { pathname, searchParams: query } = new URL(request.url, 'https://localhost');
  if (pathname === '/auth/sign_in') {
    return {
      json: { data: user },
      headers: { 'access-token': 'token', uid: user.uid, client: 'client' },
    };
  }
  if (pathname === '/api') return { json: { version: '4.21.0' } };
  if (pathname === '/api/v1/profile') return { json: user };
  if (pathname.startsWith('/uploads/')) return redirectToStorage(pathname);
  if (pathname.startsWith('/storage/')) return readStorage(request);

  const route = pathname.replace(/^\/api\/v1\/accounts\/1\/?/, '');
  const target = route.match(/^conversations\/(\d+)\/messages$/);
  if (target && request.method === 'POST') return receiveMessage(request, Number(target[1]));

  state.pendingReads += 1;
  await sleep(state.readDelay);
  state.pendingReads -= 1;
  for (const [pattern, answer] of accountRoutes) {
    const match = route.match(pattern);
    if (match) return { json: answer(match, { query }) };
  }
  return { json: { payload: [] } };
};

// Control

const readPhoto = ({ name }) => readFileSync(path.join(cache, 'photos', name));

const describeFile = ({ name, type, bytes }) => ({
  name,
  type,
  size: bytes.length,
  signature: bytes.toString('latin1', 0, 4),
  isOriginal: PHOTOS.some(photo => readPhoto(photo).equals(bytes)),
  ...(type !== 'audio/ogg' && describePhoto(bytes)),
});

const addIncoming = fields => {
  const id = state.nextId++;
  const message = createMessage({
    conversationId: 1,
    id,
    message_type: 0,
    sender: contact(1),
    ...(typeof fields === 'function' ? fields(id) : fields),
  });
  state.messages[1].push(message);
  broadcast('message.created', message);
};

const addReceivedPhoto = () => {
  const { name } = PHOTOS[0];
  const bytes = readPhoto(PHOTOS[0]);
  addIncoming(id => ({
    content: 'Segue a foto',
    attachments: [createAttachment({ name, type: 'image/jpeg', bytes }, id)],
  }));
};

/** WhatsApp refused a message that the server had accepted. */
const failLastSent = () => {
  const message = state.messages[1].findLast(({ message_type }) => message_type === 1);
  message.status = 'failed';
  message.content_attributes = { external_error: 'Falha simulada' };
  broadcast('message.updated', message);
};

/** Waits for `count` messages and then a little more, so that an extra one is also reported. */
const waitForSent = async count => {
  await waitUntil(() => state.sent.length >= count);
  await sleep(SENT_SETTLE_MS);
  return state.sent.map(({ files, ...message }) => ({
    ...message,
    files: files.map(describeFile),
  }));
};

const adb = (args, options) =>
  execFileSync('adb', args, { maxBuffer: 64 * 1024 * 1024, ...options });

const setFontScale = scale =>
  adb(['shell', 'settings', 'put', 'system', 'font_scale', String(scale)]);

const setNavigation = mode =>
  adb(
    `shell cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.${mode}`.split(
      ' ',
    ),
  );

const setServer = isOn => {
  isServerOn = isOn;
  if (!isOn) connections.forEach(connection => connection.destroy());
};

/** The app reaches this server through adb, which airplane mode does not cut. */
const setNetwork = isOn => {
  setServer(isOn);
  adb(['shell', 'cmd', 'connectivity', 'airplane-mode', isOn ? 'disable' : 'enable']);
};

const SAVED_PHOTOS = [
  ...['--uri', 'content://media/external/images/media'],
  ...['--where', `"owner_package_name='${process.env.APP_ID}'"`],
];

const listSavedPhotos = () =>
  adb(['shell', 'content', 'query', ...SAVED_PHOTOS, '--projection', '_display_name'])
    .toString()
    .split('\n')
    .flatMap(line => line.match(/_display_name=(.+)/)?.[1] ?? []);

/** Opens the app as a tap on a notification does. */
const openConversation = id => {
  const link = `https://localhost:${APP_PORT}/app/accounts/1/conversations/${id}`;
  const activity = `${process.env.APP_ID}/.MainActivity`;
  adb(['shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', link, '-n', activity]);
};

const startOver = () => {
  state = createState();
  setNetwork(true);
  setFontScale(PHONE_FONT_SCALE);
  setNavigation('gestural');
  adb(['shell', 'content', 'delete', ...SAVED_PHOTOS]);
};

const APP_DATA = ['databases', 'files', 'shared_prefs'];
const signedInData = path.join(cache, 'signed-in.tar');

const closeApp = () => adb(['shell', 'am', 'force-stop', process.env.APP_ID]);

const saveSignedIn = () => {
  closeApp();
  const data = adb(['exec-out', 'run-as', process.env.APP_ID, 'tar', 'c', ...APP_DATA]);
  writeFileSync(signedInData, data);
};

/** Signing in takes half a minute, so the other flows start from a copy of the app's data. */
const restoreSignedIn = () => {
  closeApp();
  adb(['shell', 'run-as', process.env.APP_ID, 'rm', '-rf', ...APP_DATA]);
  adb(['exec-in', 'run-as', process.env.APP_ID, 'tar', 'x'], { input: readFileSync(signedInData) });
};

const commands = {
  reset: startOver,
  'save-signed-in': saveSignedIn,
  'restore-signed-in': () => {
    startOver();
    restoreSignedIn();
  },
  'open-conversation': openConversation,
  'font-scale': setFontScale,
  navigation: setNavigation,
  network: value => setNetwork(value === 'on'),
  server: value => setServer(value === 'on'),
  mode: value => Object.assign(state, { mode: value }),
  'drop-send': value => Object.assign(state, { droppedSend: Number(value) }),
  'send-delay': value => Object.assign(state, { sendDelay: Number(value) }),
  'read-delay': value => Object.assign(state, { readDelay: Number(value) }),
  'socket-delay': value => Object.assign(state, { socketDelay: Number(value) }),
  'add-messages': count => {
    for (let index = 1; index <= count; index += 1) addIncoming({ content: `Nova ${index}` });
  },
  'add-photo': addReceivedPhoto,
  'fail-last-sent': failLastSent,
  'open-reply-window': () => Object.assign(state, { canReplyToBruno: true }),
  'wait-for-socket': () => waitUntil(() => sockets.size > 0),
  'expect-saved-photos': count => waitUntil(() => listSavedPhotos().length === Number(count)),
  'expect-shown-uploads': count => waitUntil(() => state.shownUploads.size === Number(count)),
  wait: milliseconds => sleep(Number(milliseconds)),
  'wait-for-read': () => waitUntil(() => state.pendingReads > 0),
};

const answerControl = async request => {
  const { pathname, searchParams } = new URL(request.url, 'http://localhost');
  const [, command, value] = pathname.split('/');
  if (command === 'sent') return { json: await waitForSent(Number(searchParams.get('count'))) };
  const isDone = commands[command] && (await commands[command](value)) !== false;
  return { status: isDone ? 200 : 400, json: {} };
};

const serve = (name, answer) => async (request, response) => {
  console.log(new Date().toISOString().slice(11, 23), name, request.method, request.url);
  try {
    const result = await answer(request);
    if (!result) return;
    const { status = 200, headers = {}, json, file } = result;
    const body = file ? file.bytes : Buffer.from(JSON.stringify(json));
    response.writeHead(status, {
      'content-type': file ? file.type : 'application/json',
      'content-length': body.length,
      ...headers,
    });
    response.end(body);
  } catch (error) {
    console.error(error);
    response.writeHead(500).end();
  }
};

const connections = new Set();
https
  .createServer(
    {
      key: readFileSync(path.join(cache, 'server.key')),
      cert: readFileSync(path.join(cache, 'res/raw/e2e_server.pem')),
      keepAliveTimeout: 75_000,
    },
    serve('app', answerApp),
  )
  .on('connection', connection => {
    if (!isServerOn) connection.destroy();
    connections.add(connection);
    connection.on('close', () => connections.delete(connection));
  })
  .on('tlsClientError', () => {})
  .on('upgrade', openSocket)
  .listen(APP_PORT, '127.0.0.1');
http.createServer(serve('control', answerControl)).listen(CONTROL_PORT, '127.0.0.1');
