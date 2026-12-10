# Self-hosting

You can run the editor on one machine and use it from the others on your network: a desktop with a GPU in another room, a home server, a mini PC. Renders and the aligner run on that machine, where the project is. The other devices need only a browser.

It is meant for you, or a few people who trust each other, on a network you control. There are no accounts: anyone who can reach the editor can use it. [What anyone on the network can do](#what-anyone-on-the-network-can-do) says what that means.

## Start it

On the machine that has the project, in the project folder:

```sh
npx vo-studio editor --host
```

`--host` makes the editor listen on the machine's network addresses as well as on localhost. It prints a warning, then an address for each network:

```
  ➜  Local:   http://localhost:5180/
  ➜  Network: http://192.168.1.230:5180/
```

Open the Network address on another device. The editor answers to the machine's IP addresses, its name (`http://box:5180`) and its `.local` name (`http://box.local:5180`), whichever your network resolves. To listen on one address only, name it: `--host 192.168.1.230`.

If the other device cannot connect, a firewall on the machine may be blocking the port. Allow TCP port 5180; on Ubuntu, `sudo ufw allow 5180/tcp`.

Everything works over plain http except recording. See [Recording from another device](#recording-from-another-device).

## Other names

The editor refuses a request that names a host it does not answer to. That stops a web page from reaching it by pointing its own name at your machine (DNS rebinding). To open the editor by another name, such as a DNS name you gave the machine, add that name:

```sh
npx vo-studio editor --host --allow-host studio.home.arpa
```

Give `--allow-host` more than once, or a comma-separated list, for several names.

## Recording from another device

A browser lets a page use the microphone only over https or on localhost. Opened over http from another device, the Voiceover step shows **Mic unavailable**, and **Record take** says why. **Upload…** still works, so you can record somewhere else and upload the take.

To record in the editor from another device, serve it over https in one of the ways below, or reach it through an SSH tunnel, which counts as localhost.

### A certificate of your own

`--cert` and `--key` name a certificate and its private key, both PEM files, and the editor serves https. It also answers to the names the certificate is for, so those need no `--allow-host`.

A self-signed certificate is enough at home. This makes one with OpenSSL for a machine called `box` at 192.168.1.230; put in your machine's name and address. It writes the two files to your home folder, outside the project, so they stay out of git.

```sh
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 825 \
  -keyout ~/studio-key.pem -out ~/studio-cert.pem -subj "/CN=box" \
  -addext "subjectAltName=DNS:box,DNS:box.local,IP:192.168.1.230"
npx vo-studio editor --host --cert ~/studio-cert.pem --key ~/studio-key.pem
```

Then open `https://192.168.1.230:5180`. Each browser warns about a self-signed certificate the first time. Accept it for this address, and the microphone works. A certificate from a local certificate authority, such as one [mkcert](https://github.com/FiloSottile/mkcert) makes, avoids the warning once that authority is installed on each device.

### Tailscale

If your devices are on [Tailscale](https://tailscale.com), it can give the machine a certificate that every browser trusts. Turn on HTTPS for your tailnet in Tailscale's admin console, then, with your machine's full Tailscale name:

```sh
tailscale cert --cert-file ~/box.crt --key-file ~/box.key box.example-tailnet.ts.net
npx vo-studio editor --host --cert ~/box.crt --key ~/box.key
```

Open `https://box.example-tailnet.ts.net:5180` on any device in the tailnet, at home or away, without opening anything on your router. The certificate lasts 90 days: run `tailscale cert` again before then, and restart the editor. Tailscale's certificates are publicly logged, so the machine's Tailscale name becomes public.

### Behind a proxy

If a reverse proxy on the machine already serves https, such as Caddy, nginx or Tailscale Serve, keep the editor on the machine itself and let the proxy reach it:

```sh
npx vo-studio editor --host 127.0.0.1 --allow-host studio.example.lan
```

Point the proxy at `http://127.0.0.1:5180`, and let WebSocket connections through (Caddy and Tailscale Serve do so by default). Name the address the proxy is reached by with `--allow-host`. It does not matter whether the proxy passes the Host header on or replaces it. `--host 127.0.0.1` keeps the editor off the network, and it does not print the warning.

Let the proxy pass large request bodies: a take is uploaded in one request, and a minute of one is about 11 MB. nginx refuses anything over 1 MB unless told otherwise (`client_max_body_size 0;` in the `location`). Caddy and Tailscale Serve have no limit by default.

### An SSH tunnel

From one computer, an SSH tunnel needs no certificate. Start the editor on the machine without `--host`, and on your computer run:

```sh
ssh -L 5180:localhost:5180 box
```

Open http://localhost:5180 while the tunnel is up. The browser sees localhost, so recording works. Use the same port on both ends: the editor refuses a request that names another port on localhost.

## Keep it running

On Linux, a systemd user service starts the editor when the machine starts and restarts it if it stops. Save this as `~/.config/systemd/user/vo-studio-my-channel.service`, with your project folder and flags:

```ini
[Unit]
Description=VO Studio editor for my-channel
After=network-online.target

[Service]
WorkingDirectory=%h/my-channel
# node, ffmpeg and uv must be on this PATH: `which node ffmpeg uv` shows where yours are.
Environment=PATH=%h/.local/bin:/usr/local/bin:/usr/bin:/bin
ExecStart=/usr/bin/env npx vo-studio editor --host
Restart=on-failure

[Install]
WantedBy=default.target
```

Then:

```sh
systemctl --user daemon-reload
systemctl --user enable --now vo-studio-my-channel
loginctl enable-linger "$USER"   # keep it running when you are not logged in
journalctl --user -u vo-studio-my-channel -f   # its output
```

Elsewhere, leave it running in a terminal, or under tmux or screen.

## Several projects

One editor serves one project. Start one per project, each on its own port, with `--port`:

```sh
npx vo-studio editor --host --port 5182
```

Port 5181 is the [locked editor's](review.md).

## What anyone on the network can do

Anyone who can open the editor can do everything you can in it:

- read and change the scripts, staging and library;
- record, upload and delete takes;
- render, and download what was rendered;
- commit to the project's git repository, as the git user on the machine.

The editor serves files from the project folder and from the VO Studio package, and nothing outside them. It runs on Vite's development server, which is not built to face the internet.

So:

- Use it on a network you trust: your home network, or a VPN such as Tailscale or WireGuard.
- Do not forward its port on your router, or put it on the internet any other way. There is no login.
- If guests use your network, put them on a guest network, away from the machine.
