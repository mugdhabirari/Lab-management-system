module.exports = {
  apps: [
    {
      name: "isa-backend",
      cwd: "/opt/isa-lab/backend",
      script: "server.js",
      instances: 1,
      exec_mode: "fork",
      env: {
        NODE_ENV: "production",
        PORT: 3000,
        CLIENT_URL: "https://YOUR_PUBLIC_IP.sslip.io",
        JWT_SECRET: "CHANGE_ME_TO_A_LONG_RANDOM_SECRET"
      }
    }
  ]
};
