import { UIAbility, Want } from '@kit.AbilityKit';
import { window } from '@kit.ArkUI';
import { MobileHost } from '../host/MobileHost';
import { NotifyBridge } from '../host/NotifyBridge';

export default class EntryAbility extends UIAbility {
  onCreate(want: Want): void {
    MobileHost.initialize(this.context);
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
  onForeground(): void { MobileHost.current?.foreground(); NotifyBridge.rearmFallbackIfNeeded(this.context); }
  onBackground(): void { MobileHost.current?.background(); }
  onDestroy(): void { MobileHost.current?.detach(); }
}
