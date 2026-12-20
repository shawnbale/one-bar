// SPDX-License-Identifier: GPL-3.0-or-later
// The list of undos that makes a change reversible. Each change is made as `do(change, undo)`, so the undo sits next
// to what it reverses. run() calls the undos in reverse order and carries on past any that throws, so one failed undo
// cannot leave the panel off. The undo is registered before its change runs: a change that throws halfway is undone
// too, so every undo must cope with a change that did not finish (or did not start). A part is made as
// `do(() => (this._part = new Part()), () => this._part?.destroy())`: the `?.` is there because the constructor may
// have thrown before the assignment, and it has already rolled itself back.
export class UndoStack {
    // How a failed undo is reported (a function a test can replace, to see what failed).
    static report = error => console.error(error);

    // `owner` is the object that tracks the signals connected through on().
    constructor(owner) {
        this._owner = owner;
        this._undos = [];
    }

    get size() {
        return this._undos.length;
    }

    do(change, undo) {
        this._undos.push(undo);
        change();
    }

    // Connect `object`'s signals (connectObject arguments) and disconnect them again.
    on(object, ...signalsAndHandlers) {
        this.do(() => object.connectObject(...signalsAndHandlers, this._owner),
            () => object.disconnectObject(this._owner));
    }

    // An undo whose change has already happened, or has none.
    add(undo) {
        this._undos.push(undo);
    }

    // For a constructor: runs `build`, and if it throws runs the undos registered so far and rethrows. The object never
    // reaches its caller, so nobody else could undo what it made.
    attempt(build) {
        try {
            build();
        } catch (e) {
            this.run();
            throw e;
        }
    }

    run() {
        while (this._undos.length) {
            try {
                this._undos.pop()();
            } catch (e) {
                UndoStack.report(e);
            }
        }
    }
}
