// Changes how the fake server behaves. COMMAND is a path such as "mode/fail".
const response = http.post(`http://localhost:3998/${COMMAND}`, { body: '' });
if (!response.ok) throw new Error(`${COMMAND} failed on the fake server`);
