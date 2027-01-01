/// UIKit can dismiss a web dialog without firing any of its actions. WebKit
/// requires a reply even then. Both action and dismissal run on the main thread.
final class ScriptDialogReply<Value> {
    private var completion: ((Value) -> Void)?
    private let fallback: Value

    init(fallback: Value, completion: @escaping (Value) -> Void) {
        self.fallback = fallback
        self.completion = completion
    }

    func finish(_ value: Value) {
        let callback = completion
        completion = nil
        callback?(value)
    }

    func cancel() { finish(fallback) }
    deinit { cancel() }
}
