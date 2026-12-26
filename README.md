# Moon Town online
Run on your computer (needs Node.js 18 or newer):
    npm install
    npm start
Open http://localhost:3000

Put it online: upload this folder to GitHub, then create a Node web service on a host that supports WebSockets (for example Render).
Build command: npm install    Start command: npm start
Share the address the host gives you. Everyone who opens it joins the same world.

The world is saved in world.json. Use a host with a persistent disk (set DATA_FILE to a path on it), or the world resets on restart.
Limits: coins and positions are trusted from the player's browser (cheating is possible), and names and messages are not moderated.
