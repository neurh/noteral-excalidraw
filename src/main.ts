import { Plugin, register } from "./noteral";

class MyPlugin extends Plugin {
  async onload() {
    this.addCommand({
      id: "hello",
      title: "noteral excalidraw: say hello",
      run: async () => {
        const page = await this.app.editor.getActive();
        await this.notify(page ? `Hello from “${page.title}”` : "Hello from Home");
      },
    });
  }

  onunload() {
    // Commands, events, panels and views are cleaned up automatically.
  }
}

register(MyPlugin);
