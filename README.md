# pKa search site

A small website for searching `data/pKa_Data_Table.xlsx`. There are no accounts, no database server, and no outside services at runtime. Search runs in one Python process, with the RDKit to draw structures and facilitate structure searching. The drawing tool is Ketcher, which runs in the browser.

## What you need

- Linux with Python 3.10 or newer
- On Debian or Ubuntu: `python3`, `python3-venv`, `python3-pip`, `curl`, `unzip`

```bash
sudo apt install python3 python3-venv python3-pip curl unzip
```

## Install

From this directory:

```bash
./setup.sh
```

That creates `.venv`, installs the Python packages, downloads Ketcher 3.18.0 (about 35 MB, only if `static/ketcher` is not already present), and builds `data/pka.sqlite` from `data/pKa_Data_Table.xlsx`.

## Start

```bash
./start.sh
```

The site listens on port 8000 on all interfaces (Waitress, one small Python process):

http://127.0.0.1:8000/

Use `HOST` and `PORT` if you need a different address:

```bash
HOST=127.0.0.1 PORT=8080 ./start.sh
```

## Put it behind the university web server

Run the Python process on localhost and proxy a path to it. Example nginx site, serving the application at `https://example.edu/pka/`:

```nginx
server {
    listen 443 ssl;
    server_name example.edu;

    location /pka/ {
        proxy_pass http://127.0.0.1:8000/;
        proxy_set_header Host $host;
    }
}
```

Keep the process running with systemd. A one-worker service is enough; the chemical data is held in memory.

```ini
[Service]
WorkingDirectory=/path/to/website
ExecStart=/path/to/website/.venv/bin/python app.py
Environment=HOST=127.0.0.1
Environment=PORT=8000
Restart=on-failure
```

## Update the data

Replace `data/pKa_Data_Table.xlsx`, then rebuild and restart:

```bash
.venv/bin/python build_db.py
./start.sh
```

## Files

- `data/pKa_Data_Table.xlsx` — source table (do not rename the columns)
- `data/README.txt` — dataset description and citation rules
- `data/pka.sqlite` — generated search database
- `static/` — the web page
- `static/ketcher/` — Ketcher 3.18.0 (Apache License 2.0)
- `app.py` — the web server
- `build_db.py` — reads the workbook

The dataset itself is CC BY-NC 4.0. See `data/README.txt` for the citation rules.
