const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const serverPath = path.join(__dirname, "server.js");
const managerPath = path.join(__dirname, "manager.js");

if (!fs.existsSync(managerPath)) {
    throw new Error("manager.js is missing.");
}

let source = fs.readFileSync(serverPath, "utf8");

if (source.includes('require("./manager")')) {
    throw new Error("Manager integration already exists.");
}

const parserPattern =
    /app\.use\(express\.json\(\{\s*limit:\s*"16kb"\s*\}\)\);/;

if (!parserPattern.test(source)) {
    throw new Error("Existing JSON parser was not found.");
}

source = source.replace(
    parserPattern,
    `const standardParser = express.json({
    limit: "16kb"
});

app.use((req, res, next) => {
    if (
        req.path === "/api/manager" ||
        req.path.startsWith("/api/manager/")
    ) {
        return next();
    }

    return standardParser(req, res, next);
});`
);

const anchor = "const publicLimiter = rateLimit({";

if (!source.includes(anchor)) {
    throw new Error("Manager integration point was not found.");
}

source = source.replace(
    anchor,
    `app.use(
    "/api/manager",
    (req, res, next) => {
        if (!req.session || !req.session.staff) {
            return res.status(401).json({
                message: "Unauthorized"
            });
        }

        next();
    },
    express.json({
        limit: "7mb"
    }),
    require("./manager")()
);

` + anchor
);

const temporaryPath = path.join(
    __dirname,
    "server.manager.tmp.js"
);

try {
    fs.writeFileSync(temporaryPath, source, "utf8");

    execFileSync(
        process.execPath,
        ["--check", temporaryPath],
        { stdio: "inherit" }
    );

    fs.copyFileSync(
        serverPath,
        serverPath + ".backup"
    );

    fs.renameSync(temporaryPath, serverPath);

    console.log("Manager API successfully integrated.");

} finally {
    if (fs.existsSync(temporaryPath)) {
        fs.unlinkSync(temporaryPath);
    }
}
