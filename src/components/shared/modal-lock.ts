/**
 * 文件作用：以持有者标识协调多层原生弹窗的页面滚动锁，避免迟到的关闭事件释放其他弹窗的锁。
 *
 * 模块调用关系：
 * - 上游调用方：account/account.tsx、daily-journal 的 detail-dialog、paper-scene、peer-reader 和 shooting-planner/index.tsx 调用。
 * - 下游依赖：无项目内部依赖，维护页面级持有者集合和样式状态。
 */

const holders = new Set<symbol>();
let previousOverflow = "";
export function lockModalPage(holder: symbol) {
  if (!holders.size) previousOverflow = document.body.style.overflow;
  holders.add(holder); document.body.style.overflow = "hidden";
}
export function unlockModalPage(holder: symbol) {
  if (!holders.delete(holder)) return;
  if (!holders.size) document.body.style.overflow = previousOverflow;
}
