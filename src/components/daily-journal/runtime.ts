/**
 * 文件作用：挂载日刊原生交互，协调仪表、纸张、详情和手册的事件流，并统一保存、恢复与销毁状态。
 *
 * 模块调用关系：
 * - 上游调用方：daily-journal/index.tsx 在快照挂载或替换时调用。
 * - 下游依赖：adapter 提供渲染内容，interactions 下的 dom、detail-dialog、instrument-controls、paper-scene 和 peer-reader 执行各类交互，shared 工具协调焦点与物件。
 */

import type { ReadableJournal } from '../../shared/journal-read';
import { trackFocusModality } from '../shared/focus-modality';
import { requestPeer } from '../shared/peer-objects';
import { detailHtml, genreNames, genres, hourDetailHtml } from './adapter';
import { createDeskLight } from './interactions/desk-light';
import { createDetailDialog, type DetailSnapshot } from './interactions/detail-dialog';
import { createEventScope } from './interactions/dom';
import { createInstrumentControls } from './interactions/instrument-controls';
import { createPaperPrint } from './interactions/paper-print';
import { createPaperScene, type PaperSnapshot } from './interactions/paper-scene';
import { createPeerReader, type PeerSnapshot } from './interactions/peer-reader';

export { applyTimelineFilters } from './interactions/detail-dialog';

export type ObjectSnapshot = PeerSnapshot & PaperSnapshot & {
  detail?: DetailSnapshot | null;
};

type NavigationTarget = 'paper' | 'bag' | 'book' | 'subscribe';

export function mountJournalRuntime(
  journal: ReadableJournal,
  initialHour: number,
  initialGenre: number,
  onHour: (hour: number) => void,
  onGenre: (genre: number) => void,
  initialStatic: boolean | null = null,
) {
  trackFocusModality();
  const { on, abort } = createEventScope();
  const deskLight = createDeskLight(journal);
  let destroyed = false;
  const isDestroyed = () => destroyed;
  const getHour = (): number => instruments.getHour();

  // Event handlers and the initial layout use these callbacks after all controllers exist.
  const paper = createPaperScene(on, {
    initialStatic,
    getHour,
    isDestroyed,
    endDialGesture: (): void => instruments.endDialGesture(),
    beforeModeChange() {
      instruments.endDialGesture();
      instruments.syncMotionMode();
      peer.cancelTurn();
    },
    updatePeerViewport: (): void => peer.setupViewport(),
    layoutPeerReader: (): void => peer.updateLayout(),
    matchesHandbookPortraitMeasurement: (): boolean => peer.matchesPortraitMeasurement(),
    syncDetailLayout: (): void => detail.syncDialogLayout(),
    syncOpenSourceScrollHint: (): void => detail.syncOpenSourceScrollHint(),
  });

  const instruments = createInstrumentControls(on, {
    journal,
    initialHour,
    onHour,
    mode: paper,
    markerSheets: paper.markerSheets,
    selectTimelineHour(hour) {
      paper.selectTimelineHour(hour);
      deskLight.selectHour(hour);
    },
    refreshInstrumentDetail: (): void => detail.refreshInstrumentDetail(),
  });

  const peer = createPeerReader(on, {
    initialGenre,
    onGenre,
    genreName: genre => genreNames[genres[genre]],
    mode: paper,
    isDestroyed,
    getDock: paper.getDock,
    revealBagForPeer: paper.revealBagForPeer,
    returnFromPeer: paper.returnFromPeer,
    scheduleScene: paper.scheduleScene,
    restoreDetailContext: (): void => detail.restoreContext(),
  });

  const detail = createDetailDialog(on, {
    journal,
    mode: paper,
    getHour,
    setHour: instruments.setHour,
    renderDetail: (kind, hour) => detailHtml(journal, kind, hour),
    renderHourDetail: hour => hourDetailHtml(journal, hour),
    findHandbookOpener: peer.findDetailOpener,
  });

  function navigate(target: NavigationTarget, opener: HTMLElement) {
    if (target === 'book' || target === 'subscribe') {
      if (target === 'book' && opener.dataset.genreTarget) {
        const genre = genres.findIndex(item => item === opener.dataset.genreTarget);
        if (genre >= 0) peer.followGenreLink(genre);
      }
      requestPeer(target === 'book' ? 'handbook' : 'subscription', opener);
      return;
    }
    requestPeer(null);
    paper.navigate(target);
  }

  on(window, 'hikari:peer-dock' as 'scroll', paper.preparePeerDock);
  on(document, 'click', event => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (paper.mobilePortrait && target.closest('.skip[href="#newspaper"]')) {
      event.preventDefault();
      paper.turnMobilePage('paper');
      return;
    }
    if (detail.handleClick(event, target)) return;
    const nav = target.closest<HTMLElement>('[data-nav]');
    if (nav) {
      event.preventDefault();
      navigate(nav.dataset.nav as NavigationTarget, nav);
      return;
    }
    const genre = target.closest<HTMLElement>('button[data-genre]');
    if (genre) peer.goGenre(Number(genre.dataset.genre));
  });

  // Fold panels clone the newspaper, so paint the selected hour before laying out the scene.
  instruments.renderHours();
  peer.initializePages();
  instruments.renderReadings();
  paper.setupMode();
  peer.initializeGenre();
  const stopPaperPrint = createPaperPrint(on, journal, paper, instruments.setHour);

  return {
    selectHour: instruments.selectHour,
    selectGenre: peer.selectGenre,
    isStatic: () => paper.staticMode,
    snapshot(): ObjectSnapshot {
      return { ...peer.snapshot(), ...paper.snapshot(), detail: detail.snapshot() };
    },
    restore(saved: ObjectSnapshot) {
      paper.restorePage(saved);
      peer.restoreState(saved, saved.detail?.opener);
      paper.restoreScroll(saved);

      // The peer must be open before a detail over it can restore its opener and focus.
      detail.queueRestore(saved.detail);
      if (saved.activeObject === 'handbook' || saved.activeObject === 'subscription') {
        const opener = saved.returnTarget ? document.querySelector<HTMLElement>(saved.returnTarget) : null;
        requestPeer(saved.activeObject, opener, true);
      } else detail.restoreContext();
    },
    destroy() {
      destroyed = true;
      stopPaperPrint();
      paper.stopFold();
      detail.stop();
      peer.stop();
      instruments.destroy();
      abort();
      paper.stopScheduling();
      peer.destroy();
      detail.destroy();
      paper.destroy();
      deskLight.destroy();
    },
  };
}
