import { UIAbility, Want } from '@kit.AbilityKit';
import { window } from '@kit.ArkUI';
import { MobileHost } from '../host/MobileHost';
import { NotifyBridge } from '../host/NotifyBridge';

export default class EntryAbility extends UIAbility {
  private hbTimer: number = -1;

  private clearHb(): void {
    if (this.hbTimer !== -1) {
      clearInterval(this.hbTimer);
      this.hbTimer = -1;
    }
  }

  onCreate(want: Want): void {
    NotifyBridge.setAppForeground(this.context, false);
    MobileHost.initialize(this.context);
    void NotifyBridge.rearmTimepointsIfNeeded(this.context);
    MobileHost.current?.handleWant(want);
  }
  onNewWant(want: Want): void {
    MobileHost.initialize(this.context);
    MobileHost.current?.handleWant(want);
  }
  onWindowStageCreate(stage: window.WindowStage): void {
    MobileHost.initialize(this.context);
    stage.loadContent('pages/Index');
  }
  onForeground(): void {
    NotifyBridge.setAppForeground(this.context, true);
    this.clearHb();
    this.hbTimer = setInterval(() => { NotifyBridge.setAppForeground(this.context, true); }, 30000);
    void NotifyBridge.rearmTimepointsIfNeeded(this.context);
    MobileHost.current?.foreground();
  }
  onBackground(): void {
    this.clearHb();
    NotifyBridge.setAppForeground(this.context, false);
    MobileHost.current?.background();
  }
  onDestroy(): void {
    this.clearHb();
    NotifyBridge.setAppForeground(this.context, false);
    MobileHost.current?.detach();
  }
}
