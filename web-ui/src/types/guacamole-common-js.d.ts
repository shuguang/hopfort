declare module 'guacamole-common-js' {
  export class Status {
    code: number;
    message?: string;
    isError(): boolean;
  }

  export class InputStream {
    index: number;
    onblob: ((data: string) => void) | null;
    onend: (() => void) | null;
    sendAck(message: string, code: number): void;
  }

  export class OutputStream {
    index: number;
    onack: ((status: Status) => void) | null;
    sendBlob(data: string): void;
    sendEnd(): void;
  }

  export class GuacamoleObject {
    static ROOT_STREAM: string;
    static STREAM_INDEX_MIMETYPE: string;
    index: number;
    onbody: ((stream: InputStream, mimetype: string, name: string) => void) | null;
    onundefine: (() => void) | null;
    requestInputStream(
      name: string,
      bodyCallback?: (stream: InputStream, mimetype: string) => void,
    ): void;
    createOutputStream(mimetype: string, name: string): OutputStream;
  }

  export class BlobReader {
    constructor(stream: InputStream, mimetype?: string);
    getLength(): number;
    getBlob(): Blob;
    onprogress: ((length: number) => void) | null;
    onend: (() => void) | null;
  }

  export class BlobWriter {
    constructor(stream: OutputStream);
    sendBlob(blob: Blob): void;
    sendEnd(): void;
    onack: ((status: Status) => void) | null;
    onprogress: ((blob: Blob, offset: number) => void) | null;
    oncomplete: ((blob: Blob) => void) | null;
    onerror: ((blob: Blob, offset: number, error: DOMException | null) => void) | null;
  }

  export class StringReader {
    constructor(stream: InputStream);
    ontext: ((text: string) => void) | null;
    onend: (() => void) | null;
  }

  export class StringWriter {
    constructor(stream: OutputStream);
    sendText(text: string): void;
    sendEnd(): void;
    onack: ((status: Status) => void) | null;
  }

  export class JSONReader {
    constructor(stream: InputStream);
    getLength(): number;
    getJSON(): unknown;
    onprogress: ((length: number) => void) | null;
    onend: (() => void) | null;
  }

  export class Parser {
    constructor();
    receive(packet: string, isBuffer?: boolean): void;
    oninstruction: ((opcode: string, parameters: string[]) => void) | null;
  }

  export class Tunnel {
    static State: {
      CONNECTING: number;
      OPEN: number;
      CLOSED: number;
      UNSTABLE: number;
    };
    state: number;
    connect(data?: string): void;
    disconnect(): void;
    sendMessage(...elements: unknown[]): void;
    onstatechange: ((state: number) => void) | null;
    onerror: ((status: { code: number; message?: string }) => void) | null;
    oninstruction: ((opcode: string, parameters: string[]) => void) | null;
  }

  export class WebSocketTunnel extends Tunnel {
    constructor(tunnelURL: string);
  }

  export class Display {
    getElement(): HTMLElement;
    scale(scale: number): void;
    getScale(): number;
    getWidth(): number;
    getHeight(): number;
    showCursor(shown: boolean): void;
    onresize: ((width: number, height: number) => void) | null;
  }

  export class MouseState {
    constructor(
      x?: number,
      y?: number,
      left?: boolean,
      middle?: boolean,
      right?: boolean,
      up?: boolean,
      down?: boolean,
    );
    x: number;
    y: number;
    left: boolean;
    middle: boolean;
    right: boolean;
    up: boolean;
    down: boolean;
  }

  export class Mouse {
    static State: typeof MouseState;
    constructor(element: HTMLElement);
    onmousedown: ((state: MouseState) => void) | null;
    onmouseup: ((state: MouseState) => void) | null;
    onmousemove: ((state: MouseState) => void) | null;
  }

  export class Keyboard {
    constructor(element: Window | Document | HTMLElement);
    onkeydown: ((keysym: number) => boolean | void) | null;
    onkeyup: ((keysym: number) => void) | null;
    reset(): void;
  }

  export class Client {
    constructor(tunnel: Tunnel);
    connect(data?: string): void;
    disconnect(): void;
    getDisplay(): Display;
    exportState(callback: (state: unknown) => void): void;
    importState(state: unknown, callback?: () => void): void;
    sendKeyEvent(pressed: number, keysym: number): void;
    sendMouseState(state: MouseState): void;
    sendSize(width: number, height: number): void;
    createFileStream(mimetype: string, filename: string): OutputStream;
    createClipboardStream(mimetype: string): OutputStream;
    onstatechange: ((state: number) => void) | null;
    onerror: ((status: { code: number; message?: string }) => void) | null;
    onfilesystem: ((object: GuacamoleObject, name: string) => void) | null;
    onfile: ((stream: InputStream, mimetype: string, filename: string) => void) | null;
    onclipboard: ((stream: InputStream, mimetype: string) => void) | null;
  }

  export class SessionRecording {
    constructor(source: Blob | Tunnel, refreshInterval?: number);
    onload: (() => void) | null;
    onerror: ((message: string) => void) | null;
    onprogress: ((duration: number, parsedSize?: number) => void) | null;
    onplay: (() => void) | null;
    onpause: (() => void) | null;
    onseek: ((position: number, current?: number, total?: number) => void) | null;
    getDisplay(): Display;
    isPlaying(): boolean;
    getPosition(): number;
    getDuration(): number;
    play(): void;
    pause(): void;
    seek(position: number, callback?: () => void): void;
    abort(): void;
  }

  const Guacamole: {
    Status: typeof Status;
    InputStream: typeof InputStream;
    OutputStream: typeof OutputStream;
    Object: typeof GuacamoleObject;
    BlobReader: typeof BlobReader;
    BlobWriter: typeof BlobWriter;
    StringReader: typeof StringReader;
    StringWriter: typeof StringWriter;
    JSONReader: typeof JSONReader;
    Parser: typeof Parser;
    Tunnel: typeof Tunnel;
    WebSocketTunnel: typeof WebSocketTunnel;
    Client: typeof Client;
    Mouse: typeof Mouse;
    Keyboard: typeof Keyboard;
    SessionRecording: typeof SessionRecording;
  };

  export default Guacamole;
}
