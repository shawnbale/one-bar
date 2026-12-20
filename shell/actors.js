// SPDX-License-Identifier: GPL-3.0-or-later
// Small helpers shared by the modules of the bar.
import St from 'gi://St';

import * as BoxPointer from 'resource:///org/gnome/shell/ui/boxpointer.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

export const uiScale = () => St.ThemeContext.get_for_stage(global.stage).scale_factor;

// Move `actor` to `parent` at `index` (-1 appends), detaching it from its old parent first.
export function reparent(actor, parent, index = -1) {
    actor.get_parent()?.remove_child(actor);
    parent.insert_child_at_index(actor, index);
}

// A non-modal BoxPointer chrome with `child` as its content, hidden until opened.
export function makePopup(side, child) {
    const popup = new BoxPointer.BoxPointer(side, {style_class: 'popup-menu-content', child});
    popup.add_style_class_name('popup-menu-boxpointer');
    Main.layoutManager.addChrome(popup);
    popup.hide();
    return popup;
}
