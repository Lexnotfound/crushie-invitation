# Coffee Invitation

## Project structure

```text
coffee-invitation/
├── public/
│   └── index.html
├── server.js
├── package.json
└── .gitignore
```

## Railway setup

1. Push this repository to GitHub.
2. In Railway, create a project and deploy this GitHub repository.
3. Add a PostgreSQL database to the Railway project.
4. In the Node service Variables, add:
   - `DATABASE_URL` = reference the PostgreSQL service's `DATABASE_URL`
   - `ADMIN_PASSWORD` = a strong password of at least 12 characters
   - `SESSION_SECRET` = a random secret of at least 32 characters
   - `NODE_ENV` = `production`
5. Railway should use `npm start`. The app listens on Railway's `PORT`.
6. Generate a public domain for the Node service.

The database table is created automatically on startup.

## Admin

Open your deployed website and append `#admin` to the URL, for example:

`https://your-domain.up.railway.app/#admin`

Sign in using the `ADMIN_PASSWORD` value set in Railway Variables.

Do not put passwords or database credentials in GitHub or in `public/index.html`.
