// Presses Ctrl+C in another program's console (Windows). Run by YTD with its own deno: ctrlc.js <pid>
// Needed because a hard stop would leave a live recording unfinished.
const pid = Number(Deno.args[0]);
const k = Deno.dlopen('kernel32.dll', {
    FreeConsole: { parameters: [], result: 'i32' },
    AttachConsole: { parameters: ['u32'], result: 'i32' },
    SetConsoleCtrlHandler: { parameters: ['pointer', 'i32'], result: 'i32' },
    GenerateConsoleCtrlEvent: { parameters: ['u32', 'u32'], result: 'i32' },
}).symbols;
k.FreeConsole();
if (!k.AttachConsole(pid)) Deno.exit(1);
k.SetConsoleCtrlHandler(null, 1);                       // this helper itself ignores the key
if (!k.GenerateConsoleCtrlEvent(0, 0)) Deno.exit(2);    // 0 = Ctrl+C, to everyone in that console
await new Promise((r) => setTimeout(r, 200));
Deno.exit(0);
