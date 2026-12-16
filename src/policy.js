// Contract-check practice product, CHANGE ORDER version. The contract check's change order text is not known in
// advance (it was never received in the first rehearsal), so this overlay changes no business behaviour: it releases
// the same refund desk as a new version so the change path (build, gate, blue-green switch, report_change_live,
// continuity of stored decisions) is rehearsed. A real change order's requirements are NOT implemented by it.
export const POLICY = Object.freeze({
  version: "practice-change-1",
  reply_signature: "Customer support",
});
