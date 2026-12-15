import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import * as jsxRuntime from "react/jsx-runtime";
import * as deletion from "../src/admin/components/operations/recordDeletion.js";
import { canDeleteWorkspaceModule } from "../src/utils/workspaceActions.js";

const _id = "123456789abcdef012345678";
const quote = { _id, status: "Draft", revision: 3 };
const invoice = { _id, documentStatus: "Draft", status: "Pending", editVersion: 0 };

test("deletes only the saved record and sends the displayed version, including zero", async () => {
  const requests = [];
  const request = async (...args) => { requests.push(args); return { deletedId: _id }; };
  await deletion.deleteRecord("quote", { ...quote, timeline: [{ kind: "created" }, { kind: "linked" }, { kind: "revised" }] }, request);
  await deletion.deleteRecord("invoice", invoice, request);
  await deletion.deleteRecord("project", { _id }, request);
  assert.deepEqual(requests, [
    ["delete", `/api/studio/quotations/${_id}?revision=3`],
    ["delete", `/api/invoices/${_id}?editVersion=0`],
    ["delete", `/api/studio-projects/${_id}`],
  ]);
});

test("protected or invalid records never send a delete request", async () => {
  let requests = 0;
  const request = () => { requests++; };
  for (const patch of [
    { status: "Accepted" }, { sharedAt: "today" }, { acceptedAt: "today" }, { invoiceId: _id }, { linkRevokedAt: "today" },
    { timeline: [{ kind: "shared" }] }, { history: [{ status: "Sent" }] }, { revision: 0 }, { _id: "../another" },
  ]) await assert.rejects(deletion.deleteRecord("quote", { ...quote, ...patch }, request));
  for (const patch of [
    { sourceQuotation: _id }, { documentStatus: "Sent" }, { approvedAt: "today" }, { sharedAt: "today" },
    { advancePaid: 10 }, { status: "Paid" }, { testCheckout: { receipts: [{}] } }, { editVersion: -1 },
    ...["scheduled", "sending", "unknown", "sent"].map(state => ({ scheduledDelivery: { state } })),
  ]) await assert.rejects(deletion.deleteRecord("invoice", { ...invoice, ...patch }, request));
  assert.equal(requests, 0);
});

test("studio permission and unsaved device copies remain protected", () => {
  for (const module of ["projects", "invoices", "quotations"]) {
    const user = { role: "admin", workspaceRole: "owner", workspace: { state: "active", subscriptionStatus: "active" } };
    assert.equal(canDeleteWorkspaceModule(user, module), true);
    assert.equal(canDeleteWorkspaceModule({ ...user, workspaceRole: "staff" }, module), false);
    assert.equal(canDeleteWorkspaceModule({ ...user, workspace: { state: "inactive" } }, module), false);
  }
  const checked = { enabled: true, online: true, status: "idle" };
  assert.equal(deletion.deviceDraftBlock(checked), "");
  for (const patch of [{ online: false }, { candidate: {} }, { status: "saving" }, { status: "loading" }, { status: "uncertain" }, { status: "local", isCurrent: false }]) {
    assert.ok(deletion.deviceDraftBlock({ ...checked, ...patch }));
  }
});

test("show server conflicts and an actionable safety block instead of a generic save error", () => {
  const response = data => ({ response: { data } });
  assert.match(deletion.deletionError(response({ code: "WORKSPACE_UNCERTAIN_READERS" })), /support/);
  for (const key of ["error", "message", "msg"]) {
    assert.equal(deletion.deletionError(response({ [key]: "Archive this project instead." })), "Archive this project instead.");
  }
  assert.match(deletion.deletionError(new Error("timeout")), /Refresh/);
});

// Exercise the same confirmation used by all three actions without a live studio.
const source = readFileSync(new URL("../src/admin/components/operations/RecordDeleteDialog.jsx", import.meta.url), "utf8");
const { code } = transformSync(source, { loader: "jsx", jsx: "automatic", format: "cjs" });
function dialog(request, props = {}) {
  const module = { exports: {} };
  const feedback = [];
  let unmount;
  const imports = {
    react: {
      useState: initial => [initial, value => { if (typeof value === "string" && value) feedback.push(value); }],
      useRef: current => ({ current }),
      useEffect: mount => { unmount = mount(); },
    },
    "react/jsx-runtime": jsxRuntime,
    "react-hot-toast": { success: () => feedback.push("success") },
    "./recordDeletion": deletion,
    "./workspaceData": { workspaceRequest: request },
  };
  runInNewContext(code, { module, require: name => imports[name] || {} });
  const view = module.exports.default({
    record: invoice, kind: "invoice", label: "INV-100", ...props,
    onDeleted: () => feedback.push("left editor"), onClose: () => feedback.push("cancelled"),
  });
  const [cancel, confirm] = view.props.footer.props.children;
  return { feedback, cancel: cancel.props.onClick, confirm: confirm?.props?.onClick, unmount };
}

test("blocked and cancelled dialogs never delete, even on a protected invoice", () => {
  const request = () => assert.fail("unexpected request");
  assert.equal(dialog(request, { blocked: "Save this draft first." }).confirm, undefined);
  assert.equal(dialog(request, { record: { ...invoice, status: "Paid" } }).confirm, undefined);
  const active = dialog(request);
  active.cancel();
  assert.deepEqual(active.feedback, ["cancelled"]);
});

test("no success or navigation on a rejected request, HTML fallback, missing or wrong ID", async () => {
  for (const result of ["<!doctype html>", null, { message: "ok" }, { deletedId: "other" }]) {
    const active = dialog(async () => result);
    await active.confirm();
    assert.equal(active.feedback.length, 1);
    assert.match(active.feedback[0], /could not be confirmed/);
  }
  const denied = dialog(async () => { throw { response: { data: { error: "Owner only." } } }; });
  await denied.confirm();
  assert.deepEqual(denied.feedback, ["Owner only."]);
});

test("a repeated click sends one DELETE and a late response cannot navigate a different editor", async () => {
  for (const leave of [false, true]) {
    let resolve, calls = 0;
    const active = dialog(() => { calls++; return new Promise(done => { resolve = done; }); });
    const first = active.confirm();
    const second = active.confirm();
    assert.equal(calls, 1);
    assert.deepEqual(active.feedback, []);
    if (leave) active.unmount();
    resolve({ deletedId: _id });
    await Promise.all([first, second]);
    assert.deepEqual(active.feedback, leave ? [] : ["success", "left editor"]);
  }
});
