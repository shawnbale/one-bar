# Installing from source

Most people should install One Bar from [extensions.gnome.org](https://extensions.gnome.org) (see the
[README](../README.md)). Install from source to try a change or to run an unreleased version. One Bar supports GNOME
Shell 50 and 51.

The extension's uuid is `one-bar@shawnbale.github.io`. The directory in `~/.local/share/gnome-shell/extensions/` must
have exactly this name.

## Install

1. Clone the repository there, or clone it anywhere and symlink it:

   ```
   git clone https://github.com/shawnbale/one-bar ~/.local/share/gnome-shell/extensions/one-bar@shawnbale.github.io
   ```

   or

   ```
   git clone https://github.com/shawnbale/one-bar ~/src/one-bar
   ln -s ~/src/one-bar ~/.local/share/gnome-shell/extensions/one-bar@shawnbale.github.io
   ```

2. Compile the settings schema inside the checkout:

   ```
   glib-compile-schemas schemas/
   ```

   The compiled file is not in git. Do it again after every update: if the compiled schema lacks a setting the code
   uses, One Bar does not start and the stock panel stays.

3. Log out and in again. On Wayland, GNOME Shell finds new extensions only at login.
4. Enable it:

   ```
   gnome-extensions enable one-bar@shawnbale.github.io
   ```

Disable Ubuntu Dock or Dash to Dock while you use One Bar, or you get a second dock.

## Update

```
git pull
glib-compile-schemas schemas/
```

Then log out and in again so that the Shell loads the new code. (An extension's code is cached for the whole session.)

## Uninstall

```
gnome-extensions disable one-bar@shawnbale.github.io
```

Remove the directory or symlink from `~/.local/share/gnome-shell/extensions/`. To also remove the settings:

```
dconf reset -f /org/gnome/shell/extensions/one-bar/
```

## Build the zip

`pack.sh [OUT_DIR]` builds the zip that is uploaded to extensions.gnome.org. It writes
`one-bar@shawnbale.github.io.shell-extension.zip` into `OUT_DIR`, by default the current directory.

```
./pack.sh /tmp
```

Install the zip:

```
gnome-extensions install --force /tmp/one-bar@shawnbale.github.io.shell-extension.zip
```

Then log out and in again and enable the extension as above. Use `pack.sh` and not a plain `gnome-extensions pack`,
which leaves out `widgets.js` and `color-picker.js`.

## Moving from the old uuid

Earlier source installs used the uuid `one-bar@user.local`. If you installed from source then, move to the new
uuid like this:

1. Disable the old one: `gnome-extensions disable one-bar@user.local`.
2. Rename the directory, or recreate the symlink, to `one-bar@shawnbale.github.io` in
   `~/.local/share/gnome-shell/extensions/`.
3. Log out and in again.
4. Enable the new one: `gnome-extensions enable one-bar@shawnbale.github.io`.

Your settings are kept. They belong to the schema id `org.gnome.shell.extensions.one-bar` and its dconf path, and
neither changed.
