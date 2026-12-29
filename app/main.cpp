// barracuda-cli: UCI engine + headless tools (perft, bench, self-play, training, tactical suites).
#include <atomic>
#include <chrono>
#include <cmath>
#include <ctime>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <map>
#include <random>
#include <mutex>
#include <sstream>
#include <string>
#include <thread>
#include <unordered_set>
#include <vector>

#include "barracuda/engine/human_model.h"
#include "barracuda/engine/import_pgn.h"
#include "barracuda/engine/match.h"
#include "barracuda/engine/movegen.h"
#include "barracuda/engine/notation.h"
#include "barracuda/engine/publish.h"
#include "barracuda/engine/search.h"
#include "barracuda/engine/selfplay.h"
#include "barracuda/engine/suite.h"
#include "barracuda/nnue/dataset.h"
#include "barracuda/nnue/network.h"
#include "barracuda/nnue/trainer.h"

using namespace barracuda;

namespace {

constexpr const char* kVersion = "Barracuda 1.0";
std::atomic<bool> g_stop{false};

// --------------------------------------------------------------------------- args
struct Args {
    std::vector<std::string> positional;
    std::map<std::string, std::string> opts;
    std::string get(const std::string& k, const std::string& def = "") const {
        auto it = opts.find(k);
        return it == opts.end() ? def : it->second;
    }
    long long num(const std::string& k, long long def) const {
        auto it = opts.find(k);
        return it == opts.end() ? def : std::stoll(it->second);
    }
    double real(const std::string& k, double def) const {
        auto it = opts.find(k);
        return it == opts.end() ? def : std::stod(it->second);
    }
    bool has(const std::string& k) const { return opts.count(k) != 0; }
};

Args parse_args(int argc, char** argv, int first) {
    Args a;
    for (int i = first; i < argc; ++i) {
        std::string s = argv[i];
        if (s.rfind("--", 0) == 0) {
            const std::string key = s.substr(2);
            if (i + 1 < argc && std::string(argv[i + 1]).rfind("--", 0) != 0) a.opts[key] = argv[++i];
            else a.opts[key] = "1";
        } else {
            a.positional.push_back(s);
        }
    }
    return a;
}

std::shared_ptr<const nnue::Network> try_load_net(const std::string& path, bool verbose) {
    std::string err;
    auto net = nnue::load_network(path, &err);
    if (!net) {
        if (verbose) std::cerr << "info string cannot load network: " << err << "\n";
        return nullptr;
    }
    if (verbose)
        std::cerr << "info string loaded network " << path << " (epochs " << net->epochs_trained() << ", "
                  << nnue::simd_backend() << ")\n";
    return net;
}

std::shared_ptr<const nnue::Network> autoload_net(const char* argv0) {
    std::vector<std::filesystem::path> candidates = {"barracuda.bnn"};
    std::error_code ec;
    const auto exe_dir = std::filesystem::absolute(argv0, ec).parent_path();
    if (!ec) candidates.push_back(exe_dir / "barracuda.bnn");
    for (const auto& c : candidates)
        if (std::filesystem::exists(c, ec)) return try_load_net(c.string(), false);
    return nullptr;
}

std::string pv_string(const std::vector<Move>& pv) {
    std::string s;
    for (Move m : pv) s += m.to_uci() + " ";
    if (!s.empty()) s.pop_back();
    return s;
}

void print_info(const SearchInfo& i) {
    std::printf("info depth %d seldepth %d score %s nodes %llu nps %llu time %lld hashfull %d pv %s\n", i.depth,
                i.seldepth, score_to_uci(i.score).c_str(), (unsigned long long)i.nodes, (unsigned long long)i.nps,
                (long long)i.time_ms, i.hashfull, pv_string(i.pv).c_str());
    std::fflush(stdout);
}

// --------------------------------------------------------------------------- bench
const char* BENCH_FENS[] = {
    "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
    "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
    "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1",
    "r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10",
    "rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8",
    "r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4",
    "6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1",
    "8/8/4k3/8/2p5/8/B2P2K1/8 w - - 0 1",
};

int cmd_bench(int depth, std::shared_ptr<const nnue::Network> net) {
    Search search(16);
    search.set_network(net);
    std::uint64_t nodes = 0;
    const auto t0 = std::chrono::steady_clock::now();
    for (const char* fen : BENCH_FENS) {
        search.new_game();
        SearchLimits lim;
        lim.depth = depth;
        const SearchResult r = search.go(Position(fen), lim);
        nodes += r.nodes;
        std::printf("%-72s depth %2d best %-6s score %s\n", fen, r.depth, r.best.to_uci().c_str(),
                    score_to_string(r.score).c_str());
    }
    const double s = std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count();
    std::printf("===========================\nTotal time (ms) : %lld\nNodes searched  : %llu\nNodes/second    : %llu\n",
                (long long)(s * 1000), (unsigned long long)nodes, (unsigned long long)(double(nodes) / std::max(s, 1e-9)));
    std::printf("Evaluator       : %s\n", search.nnue_active() ? "NNUE" : "classical");
    return 0;
}

int cmd_perft(int depth, const std::string& fen) {
    Position pos;
    if (!fen.empty() && !pos.set_fen(fen)) {
        std::cerr << "bad fen\n";
        return 1;
    }
    const auto t0 = std::chrono::steady_clock::now();
    std::uint64_t total = 0;
    MoveList list;
    generate_moves(pos, list);
    for (Move m : list) {
        pos.do_move(m);
        const std::uint64_t n = depth > 1 ? perft(pos, depth - 1) : 1;
        pos.undo_move();
        total += n;
        std::printf("%s: %llu\n", m.to_uci().c_str(), (unsigned long long)n);
    }
    const double s = std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count();
    std::printf("\nNodes: %llu  (%.2f Mnps)\n", (unsigned long long)total, double(total) / std::max(s, 1e-9) / 1e6);
    return 0;
}

int cmd_selfplay(const Args& a, std::shared_ptr<const nnue::Network> net) {
    SelfPlayConfig cfg;
    cfg.games = int(a.num("games", 10));
    cfg.depth = int(a.num("depth", 6));
    cfg.nodes = std::uint64_t(a.num("nodes", 0));
    cfg.random_plies = int(a.num("random-plies", 8));
    cfg.output_path = a.get("out", "selfplay.txt");
    cfg.seed = std::uint64_t(a.num("seed", 0));
    const int threads = std::max(1, int(a.num("threads", 1)));

    std::mutex io;
    std::atomic<int> games_done{0};
    std::atomic<std::uint64_t> positions{0};
    auto worker = [&](int id) {
        SelfPlayConfig c = cfg;
        c.games = cfg.games / threads + (id < cfg.games % threads ? 1 : 0);
        if (c.seed) c.seed += std::uint64_t(id) * 7919;
        else c.seed = std::uint64_t(std::chrono::steady_clock::now().time_since_epoch().count()) + std::uint64_t(id) * 7919;
        Search search(16);
        search.set_network(net);
        if (a.has("style")) {
            // Barracuda's full personality: strange moves, no draws, king hunt, attack hunger,
            // switching to defence when the game turns (traps need a human opponent: off here)
            StyleOptions so;
            so.enabled = true;
            so.contempt = 20;
            so.hunt = true;
            so.aggression = 100;
            so.adaptive = true;
            search.set_style(so);
        }
        SelfPlayCallbacks cb;
        cb.on_game_end = [&](const SelfPlayStats& st, const std::string& res) {
            std::lock_guard<std::mutex> lk(io);
            (void)st;
            const int g = ++games_done;
            std::printf("game %d/%d  %s\n", g, cfg.games, res.c_str());
            std::fflush(stdout);
        };
        SelfPlayStats st;
        std::string err;
        if (!run_selfplay(search, c, g_stop, cb, &st, &err)) {
            std::lock_guard<std::mutex> lk(io);
            std::cerr << "selfplay error: " << err << "\n";
        }
        positions += st.positions;
    };
    std::vector<std::thread> pool;
    for (int i = 0; i < threads; ++i) pool.emplace_back(worker, i);
    for (auto& t : pool) t.join();
    std::printf("wrote %llu positions to %s\n", (unsigned long long)positions.load(), cfg.output_path.c_str());
    return 0;
}

int cmd_train(const Args& a) {
    const std::string data_path = a.get("data");
    const std::string out_path = a.get("out", "barracuda.bnn");
    if (data_path.empty()) {
        std::cerr << "usage: barracuda-cli train --data <file> [--out barracuda.bnn] [--net init.bnn] [--epochs N] "
                     "[--batch N] [--lr X] [--lambda X] [--threads N] [--max-samples N]\n";
        return 1;
    }
    nnue::FloatNetwork net;
    if (a.has("net")) {
        std::string err;
        if (!net.load(a.get("net"), &err)) {
            std::cerr << err << "\n";
            return 1;
        }
        std::printf("resuming from %s (%u epochs)\n", a.get("net").c_str(), net.epochs_trained);
    } else {
        net.init_random(std::uint64_t(a.num("seed", 1)));
    }

    nnue::Dataset data;
    nnue::Dataset::LoadStats ls;
    std::string err;
    std::printf("loading %s ...\n", data_path.c_str());
    if (!data.load_text(data_path, std::uint64_t(a.num("max-samples", 0)), &ls, &err, &g_stop)) {
        std::cerr << err << "\n";
        return 1;
    }
    std::printf("loaded %llu samples (%llu rejected lines)\n", (unsigned long long)ls.accepted,
                (unsigned long long)ls.rejected);

    nnue::TrainerConfig cfg;
    cfg.epochs = int(a.num("epochs", 10));
    cfg.batch_size = int(a.num("batch", 8192));
    cfg.learning_rate = float(a.real("lr", 1e-3));
    cfg.lambda = float(a.real("lambda", 0.75));
    cfg.threads = int(a.num("threads", 0));
    cfg.lr_decay = float(a.real("lr-decay", 0.9));
    nnue::Trainer trainer(net, cfg);
    auto last = std::chrono::steady_clock::now();
    trainer.run(
        data, g_stop,
        [&](const nnue::TrainingProgress& p) {
            const auto now = std::chrono::steady_clock::now();
            if (now - last < std::chrono::milliseconds(500)) return;
            last = now;
            std::printf("\repoch %d/%d  batch %llu/%llu  loss %.6f  %.0f pos/s   ", p.epoch, p.epochs,
                        (unsigned long long)p.batch, (unsigned long long)p.batches_per_epoch, p.train_loss,
                        p.samples_per_sec);
            std::fflush(stdout);
        },
        [&](const nnue::TrainingProgress& p) {
            std::printf("\repoch %d/%d  train %.6f  val %.6f  lr %.2e  %.0f pos/s\n", p.epoch, p.epochs, p.train_loss,
                        p.val_loss, p.learning_rate, p.samples_per_sec);
            std::string e;
            if (!net.save(out_path, &e)) std::cerr << e << "\n";
        });
    std::printf("saved %s\n", out_path.c_str());
    return 0;
}

int cmd_match(const Args& a, std::shared_ptr<const nnue::Network> net) {
    if (!net) {
        std::cerr << "match: no network loaded (use --net file.bnn or place barracuda.bnn next to the binary)\n";
        return 1;
    }
    MatchConfig cfg;
    cfg.games = int(a.num("games", 40));
    cfg.movetime_ms = int(a.num("movetime", 100));
    cfg.seed = std::uint64_t(a.num("seed", 0));
    Search nn(16), classical(16);
    nn.set_network(net);
    nn.set_eval_mode(EvalMode::NNUE);
    classical.set_eval_mode(EvalMode::CLASSICAL);
    std::printf("NNUE vs classical: %d games at %d ms/move\n", cfg.games, cfg.movetime_ms);
    MatchCallbacks cb;
    cb.on_game_end = [](const MatchStats& st, const std::string& d) {
        std::printf("game %3d  %s   +%d =%d -%d  Elo %+.0f +/- %.0f\n", st.games_done, d.c_str(), st.wins, st.draws,
                    st.losses, st.elo.elo, st.elo.error);
        std::fflush(stdout);
    };
    MatchStats st;
    run_match(nn, classical, cfg, g_stop, cb, &st);
    std::printf("\nresult: +%d =%d -%d  score %.1f%%  ->  NNUE is %+.0f +/- %.0f Elo vs classical\n", st.wins, st.draws,
                st.losses, st.elo.score * 100.0, st.elo.elo, st.elo.error);
    return 0;
}

// ---- learning from the website's games ------------------------------------------------------------
// Each collected game is one JSON object: {"v":1,"start":"startpos|<fen>","moves":"e2e4 e7e5 ...","result":"1-0",...}
// (JSON lines, or the CSV a Google Form produces - quotes doubled). Every quiet position after the opening
// becomes a training sample "<fen> | <white score cp> | <result>", the same format the trainer reads.
std::vector<std::string> extract_json_objects(const std::string& text) {
    std::vector<std::string> out;
    int depth = 0;
    bool in_str = false;
    std::size_t begin = 0;
    for (std::size_t i = 0; i < text.size(); ++i) {
        const char c = text[i];
        if (depth > 0 && in_str) { // string state only matters inside an object (CSV cells are wrapped in quotes)
            if (c == '\\') ++i;
            else if (c == '"') in_str = false;
            continue;
        }
        if (depth > 0 && c == '"') in_str = true;
        else if (c == '{') {
            if (depth++ == 0) begin = i;
        } else if (c == '}' && depth > 0 && --depth == 0) {
            out.push_back(text.substr(begin, i - begin + 1));
        }
    }
    return out;
}

std::string json_string_field(const std::string& obj, const std::string& key) {
    const std::string needle = "\"" + key + "\"";
    const auto k = obj.find(needle);
    if (k == std::string::npos) return {};
    auto p = obj.find(':', k + needle.size());
    if (p == std::string::npos) return {};
    p = obj.find('"', p + 1);
    if (p == std::string::npos) return {};
    const auto e = obj.find('"', p + 1);
    return e == std::string::npos ? std::string{} : obj.substr(p + 1, e - p - 1);
}

int cmd_import_games(const Args& a, std::shared_ptr<const nnue::Network> net) {
    const std::string in_path = a.get("in");
    const std::string out_path = a.get("out", "human.txt");
    if (in_path.empty()) {
        std::cerr << "usage: barracuda-cli import-games --in games.csv|games.jsonl [--out human.txt] [--depth 6] [--skip-plies 8]\n";
        return 1;
    }
    std::ifstream f(in_path);
    if (!f) {
        std::cerr << "cannot open '" << in_path << "'\n";
        return 1;
    }
    std::stringstream buf;
    buf << f.rdbuf();
    const std::string text = buf.str();
    auto usable = [](const std::vector<std::string>& v) {
        for (const std::string& o : v)
            if (!json_string_field(o, "moves").empty() && !json_string_field(o, "result").empty()) return true;
        return false;
    };
    auto objs = extract_json_objects(text);
    if (!usable(objs)) { // CSV export: the JSON is quoted and its quotes are doubled
        std::string un;
        for (std::size_t i = 0; i < text.size(); ++i) {
            if (text[i] == '"' && i + 1 < text.size() && text[i + 1] == '"') ++i;
            un += text[i];
        }
        objs = extract_json_objects(un);
    }

    Search search(32);
    search.set_network(net);
    const int depth = int(a.num("depth", 6));
    const int skip = int(a.num("skip-plies", 8));
    std::ofstream out(out_path, std::ios::trunc);
    if (!out) {
        std::cerr << "cannot write '" << out_path << "'\n";
        return 1;
    }
    std::unordered_set<Key> seen;
    int games = 0, bad = 0;
    std::uint64_t positions = 0;
    for (const std::string& o : objs) {
        const std::string res = json_string_field(o, "result");
        const std::string moves = json_string_field(o, "moves");
        const std::string start = json_string_field(o, "start");
        const char* res_str = res == "1-0" ? "1.0" : res == "0-1" ? "0.0" : res == "1/2-1/2" ? "0.5" : nullptr;
        if (!res_str || moves.empty()) { ++bad; continue; }
        Position pos;
        if (!start.empty() && start != "startpos" && !pos.set_fen(start)) { ++bad; continue; }
        std::vector<Move> line;
        {
            Position tmp = pos;
            std::istringstream ss(moves);
            std::string tok;
            bool ok = true;
            while (ss >> tok) {
                const Move m = parse_uci_move(tmp, tok);
                if (!m) { ok = false; break; }
                line.push_back(m);
                tmp.do_move(m);
            }
            if (!ok || line.empty()) { ++bad; continue; }
        }
        ++games;
        for (std::size_t i = 0; i < line.size(); ++i) {
            const Move m = line[i];
            if (int(i) >= skip && !pos.in_check() && m.is_quiet() && game_result(pos) == GameResult::ONGOING &&
                seen.insert(pos.key()).second) {
                SearchLimits lim;
                lim.depth = depth;
                const SearchResult r = search.go(pos, lim);
                if (r.best && !is_mate_score(r.score)) {
                    const int white = pos.side_to_move() == WHITE ? r.score : -r.score;
                    out << pos.fen() << " | " << white << " | " << res_str << "\n";
                    ++positions;
                }
            }
            pos.do_move(m);
        }
    }
    std::printf("games: %d used, %d skipped (invalid)  ->  %llu training positions written to %s\n", games, bad,
                (unsigned long long)positions, out_path.c_str());
    std::printf("next: cat selfplay.txt %s > all.txt && barracuda-cli train --data all.txt --net barracuda.bnn\n", out_path.c_str());
    return 0;
}

// Writes the website's network + manifest.json. The match decides whether the site uses the network:
// it is only switched on when it actually beats the classical evaluator (or with --force-nnue).
int cmd_publish(const Args& a) {
    PublishOptions opt;
    opt.net_path = a.get("net", "barracuda.bnn");
    opt.out_dir = a.get("out", "web/net");
    opt.games = int(a.num("games", 40));
    opt.movetime_ms = int(a.num("movetime", 100));
    opt.force_nnue = a.has("force-nnue");
    opt.force_classical = a.has("force-classical");
    opt.human_path = a.get("human", "human.mdl");
    const PublishLog log = [](const std::string& s) { std::printf("%s\n", s.c_str()); std::fflush(stdout); };
    const PublishResult r = publish_network(opt, g_stop, log);
    if (!r.ok) {
        std::cerr << "publish failed: " << r.error << "\n";
        return 1;
    }
    std::printf("\npublished to %s: eval=%s, Elo ~%.0f%s\n", opt.out_dir.c_str(), r.use_nnue ? "nnue" : "classical", r.elo,
                r.use_nnue && r.elo_error > 0 ? (" +/- " + std::to_string(int(std::lround(r.elo_error)))).c_str() : "");
    if (r.has_net && !r.use_nnue)
        std::printf("note: the network did not beat the classical evaluator yet, so the site only draws it and still plays with the classical one.\n"
                    "      Train longer (more self-play data / epochs) and publish again, or use --force-nnue.\n");
    if (a.has("push")) {
        const std::string root = find_repo_root(opt.out_dir);
        if (root.empty()) { std::cerr << "not inside a git repository\n"; return 1; }
        const std::string msg = "Update network (" + std::to_string(r.epochs) + " epochs)";
        if (!git_commit_and_push(root, opt.out_dir, msg, log)) { std::cerr << "git commit/push failed (see above)\n"; return 1; }
        std::printf("pushed: the website updates in a couple of minutes\n");
    } else {
        std::printf("next: git add %s && git commit -m \"Update network\" && git push   (or add --push)\n", opt.out_dir.c_str());
    }
    return 0;
}

// Strange style vs the same engine playing normally: how often the style changes the move, and what it costs.
int cmd_style_test(const Args& a, std::shared_ptr<const nnue::Network> net) {
    MatchConfig cfg;
    cfg.games = int(a.num("games", 20));
    cfg.movetime_ms = int(a.num("movetime", 200));
    cfg.seed = std::uint64_t(a.num("seed", 0));
    Search styled(16), plain(16);
    styled.set_network(net);
    plain.set_network(net);
    StyleOptions so;
    so.enabled = true;
    so.margin_percent = int(a.num("margin", 100));
    so.verify_percent = int(a.num("verify", 0));
    so.trap = int(a.num("trap", 0));
    so.goal = unsigned(a.num("goal", 0));
    so.brilliant = int(a.num("brilliant", 0));
    so.tricky = int(a.num("tricky", 0));
    so.contempt = int(a.num("contempt", 0));
    so.hunt = a.num("hunt", 0) != 0;
    so.aggression = int(a.num("aggr", 0));
    so.adaptive = a.num("adaptive", 0) != 0;
    styled.set_style(so);
    std::printf("strange style vs normal play: %d games at %d ms/move\n", cfg.games, cfg.movetime_ms);
    MatchCallbacks cb;
    cb.on_game_end = [&](const MatchStats& st, const std::string& d) {
        std::printf("game %3d  %-58s +%d =%d -%d\n", st.games_done, d.c_str(), st.wins, st.draws, st.losses);
        std::fflush(stdout);
    };
    MatchStats st;
    run_match(styled, plain, cfg, g_stop, cb, &st);
    const double pct = styled.style_decisions() ? 100.0 * double(styled.styled_moves()) / double(styled.style_decisions()) : 0.0;
    std::printf("\nunusual moves played: %llu of %llu (%.0f%%)\nresult for the strange style: +%d =%d -%d  ->  %+.0f +/- %.0f Elo vs normal play\n",
                (unsigned long long)styled.styled_moves(), (unsigned long long)styled.style_decisions(), pct, st.wins, st.draws,
                st.losses, st.elo.elo, st.elo.error);
    return 0;
}

// Barracuda against a human-like opponent (the shallow "human model" the traps are aimed at):
// with traps off and on, how often it wins and in how many moves.
int cmd_trap_test(const Args& a, std::shared_ptr<const nnue::Network> net) {
    const int games = int(a.num("games", 10));
    const int ms = int(a.num("movetime", 100));
    const int trap = int(a.num("trap", 100));
    std::shared_ptr<const HumanModel> human_model; // optional: what Barracuda believes about how people play
    if (a.has("human")) {
        std::string herr;
        human_model = HumanModel::load(a.get("human"), &herr);
        if (!human_model) { std::cerr << herr << "\n"; return 1; }
        std::printf("using the human model %s (first-choice accuracy %.0f%%)\n", a.get("human").c_str(), 100.0 * double(human_model->top1));
    }
    std::printf("Barracuda vs a human-like opponent (2-ply search, sometimes 1-ply): %d games per setting at %d ms/move\n", games, ms);
    for (int pass = 0; pass < 2; ++pass) {
        const bool traps = pass == 1;
        int wins = 0, draws = 0, losses = 0, win_moves = 0, traps_set = 0, traps_sprung = 0;
        for (int g = 0; g < games && !g_stop; ++g) {
            std::mt19937_64 rng(std::uint64_t(1000 + g)); // same openings and same human "mood" for both settings
            Search engine(16), human(4);
            engine.set_network(net);
            human.set_network(net);
            StyleOptions so;
            so.enabled = true;
            so.contempt = 30;
            so.trap = traps ? trap : 0;
            so.margin_percent = int(a.num("margin", 100));
            so.hunt = a.num("hunt", 1) != 0;
            so.aggression = int(a.num("aggr", 100));
            so.adaptive = a.num("adaptive", 1) != 0;
            so.seed = std::uint64_t(g + 1);
            engine.set_style(so);
            if (human_model) engine.set_human_model(human_model);
            Position pos;
            pos.set_fen(Position::START_FEN);
            for (int i = 0; i < 4; ++i) { // varied openings
                const MoveList l = legal_moves(pos);
                pos.do_move(l[std::size_t(rng() % l.size)]);
            }
            const Color us = (g & 1) ? BLACK : WHITE;
            Move expected;
            std::string reason;
            GameResult res = GameResult::ONGOING;
            int plies = 0;
            for (; plies < 300 && (res = game_result(pos, &reason)) == GameResult::ONGOING && !g_stop; ++plies) {
                Move m;
                if (pos.side_to_move() == us) {
                    SearchLimits lim;
                    lim.movetime_ms = ms;
                    const SearchResult r = engine.go(pos, lim);
                    m = r.best;
                    expected = r.trap_reply;
                    if (expected) ++traps_set;
                } else {
                    m = human.predict_human(pos, rng() % 5 == 0 ? 1 : 2);
                    if (expected && m == expected) ++traps_sprung;
                    expected = Move();
                }
                if (!m) break;
                pos.do_move(m);
            }
            const bool white_won = res == GameResult::WHITE_WINS, black_won = res == GameResult::BLACK_WINS;
            if ((white_won && us == WHITE) || (black_won && us == BLACK)) ++wins, win_moves += (plies + 1) / 2;
            else if (white_won || black_won) ++losses;
            else ++draws;
        }
        std::printf("traps %-3s: +%d =%d -%d   average win in %.1f moves   traps set %d, fallen into %d\n", traps ? "on" : "off", wins,
                    draws, losses, wins ? double(win_moves) / wins : 0.0, traps_set, traps_sprung);
        std::fflush(stdout);
    }
    return 0;
}

// Human games from a PGN file (for example the Lichess database) -> training positions.
int cmd_import_pgn(const Args& a, std::shared_ptr<const nnue::Network> net) {
    const std::string in_path = a.get("in", "-");
    const std::string out_path = a.get("out", "human.txt");
    ImportPgnOptions o;
    o.max_games = int(a.num("games", 50000));
    o.min_elo = int(a.num("min-elo", 0));
    o.max_elo = int(a.num("max-elo", 0));
    o.skip_plies = int(a.num("skip-plies", 10));
    o.every = int(a.num("every", 3));
    o.min_plies = int(a.num("min-plies", 20));
    o.depth = int(a.num("depth", 5));
    o.threads = std::max(1, int(a.num("threads", int(std::thread::hardware_concurrency()))));
    o.use_pgn_eval = a.num("pgn-eval", 1) != 0;
    o.moves_out = a.get("moves-out");
    o.moves_every = int(a.num("moves-every", 2));
    o.moves_only = a.num("moves-only", 0) != 0;
    std::ifstream file;
    std::istream* in = &std::cin;
    if (in_path != "-") {
        file.open(in_path);
        if (!file) {
            std::cerr << "cannot open '" << in_path << "'\n";
            return 1;
        }
        in = &file;
    }
    std::printf("reading up to %d games (Elo %d..%d, one position in %d after ply %d), %d threads, depth %d\n", o.max_games,
                o.min_elo, o.max_elo, o.every, o.skip_plies, o.threads, o.depth);
    ImportPgnStats st;
    std::string err;
    if (!import_pgn(*in, out_path, o, net, g_stop, st, &err, [](const std::string& m) {
            std::printf("  %s\n", m.c_str());
            std::fflush(stdout);
        })) {
        std::cerr << err << "\n";
        return 1;
    }
    std::printf("games: %d read, %d used (Elo filter %d, too short %d, other %d, illegal moves %d)\n", st.games_seen, st.games_used,
                st.rejected_elo, st.rejected_short, st.rejected_other, st.illegal);
    if (!o.moves_only)
        std::printf("%llu training positions written to %s (%llu scored from the PGN's own evaluation, %llu by search)\n",
                    (unsigned long long)st.positions, out_path.c_str(), (unsigned long long)st.from_pgn_eval,
                    (unsigned long long)st.from_search);
    if (!o.moves_out.empty())
        std::printf("%llu human moves written to %s (next: barracuda-cli train-human --data %s)\n",
                    (unsigned long long)st.moves_written, o.moves_out.c_str(), o.moves_out.c_str());
    return 0;
}

// Learn how people choose moves from "fen | uci" lines (see import-pgn --moves-out).
int cmd_train_human(const Args& a) {
    const std::string data = a.get("data", "human_moves.txt");
    const std::string out = a.get("out", "human.mdl");
    HumanModel model;
    if (a.has("resume") && !HumanModel::load(a.get("resume")))
        std::printf("note: could not read %s, starting from zero\n", a.get("resume").c_str());
    else if (a.has("resume")) model = *HumanModel::load(a.get("resume"));
    HumanTrainOptions o;
    o.epochs = int(a.num("epochs", 6));
    o.batch = int(a.num("batch", 2048));
    o.lr = float(a.real("lr", 0.05));
    o.threads = int(a.num("threads", 0));
    o.max_samples = int(a.num("max-samples", 0));
    HumanTrainStats st;
    std::string err;
    if (!train_human_model(data, model, o, g_stop, st, &err, [](const std::string& m) {
            std::printf("%s\n", m.c_str());
            std::fflush(stdout);
        })) {
        std::cerr << err << "\n";
        return 1;
    }
    if (!model.save(out, &err)) {
        std::cerr << err << "\n";
        return 1;
    }
    std::printf("\nwhat people like (positive) and avoid (negative):\n");
    std::vector<int> idx(kHumanFeatures);
    for (int i = 0; i < kHumanFeatures; ++i) idx[std::size_t(i)] = i;
    std::sort(idx.begin(), idx.end(), [&](int x, int y) { return std::fabs(model.w[x]) > std::fabs(model.w[y]); });
    for (int k = 0; k < 12; ++k) std::printf("  %+6.2f  %s\n", double(model.w[idx[std::size_t(k)]]), HumanModel::feature_name(idx[std::size_t(k)]));
    std::printf("\nsaved %s. Held-out: the move people played was the model's first choice %.1f%% of the time, in its top three %.1f%% "
                "(guessing at random: %.1f%%; a 2-ply search as the guess: %.1f%%).\n",
                out.c_str(), 100 * st.val_top1, 100 * st.val_top3, 100 * st.baseline_top1, 100 * st.val_top1_shallow);
    if (st.val_top1 < st.val_top1_shallow)
        std::printf("note: on these games the simple 2-ply guess predicts people better than the model, so the traps may do better without "
                    "human.mdl (do not publish it). More games or a narrower rating window (--min-elo / --max-elo when importing) can help.\n");
    return 0;
}

// How often each goal is reached against the human-like opponent, without and with the goal set.
int cmd_goal_test(const Args& a, std::shared_ptr<const nnue::Network> net) {
    const int games = int(a.num("games", 10)), ms = int(a.num("movetime", 100));
    const unsigned goal = unsigned(a.num("goal", MOTIF_QUEEN_FORK));
    const int brilliant = int(a.num("brilliant", 0));
    std::shared_ptr<const HumanModel> hm;
    if (a.has("human")) hm = HumanModel::load(a.get("human"));
    std::ofstream dump; // --dump FILE: every move Barracuda played, with its label (to check with another engine)
    if (a.has("dump")) dump.open(a.get("dump"));
    for (int on = a.has("only") ? 1 : 0; on < 2; ++on) {
        int reached = 0, wins = 0, losses = 0, brill = 0, tricks = 0, games_b = 0, games_t = 0;
        for (int g = 0; g < games && !g_stop; ++g) {
            std::mt19937_64 rng(std::uint64_t(1000 + g + int(a.num("seed", 0))));
            Search engine(16), human(4);
            engine.set_network(net);
            if (hm) { engine.set_human_model(hm); human.set_human_model(hm); }
            StyleOptions so;
            so.enabled = so.hunt = so.adaptive = true;
            so.aggression = 100;
            so.contempt = 40;
            so.verify_percent = on ? int(a.num("verify", 35)) : 0;
            so.goal = on ? goal : 0;
            so.brilliant = on ? brilliant : 0;
            so.tricky = on ? int(a.num("tricky", 0)) : 0;
            so.tal = on && a.num("tal", 0) != 0;
            if (so.tal) so.aggression = 300, so.contempt = 100;
            so.seed = std::uint64_t(g + 1);
            engine.set_style(so);
            Position pos;
            for (int i = 0; i < 4; ++i) { const MoveList l = legal_moves(pos); pos.do_move(l.moves[rng() % std::size_t(l.size)]); }
            const Color us = (g & 1) ? BLACK : WHITE;
            GameResult res = GameResult::ONGOING;
            bool hit = false;
            int gb = 0, gt = 0;
            for (int ply = 0; ply < 240 && !g_stop && (res = game_result(pos)) == GameResult::ONGOING; ++ply) {
                Move m;
                if (pos.side_to_move() == us) {
                    SearchLimits lim;
                    lim.movetime_ms = ms;
                    if (on && a.num("need", 0)) { so.need_brilliant = gb < 1; so.need_tricky = gt < 3; engine.set_style(so); }
                    const SearchResult r = engine.go(pos, lim);
                    gb += r.label == MoveLabel::Brilliant;
                    gt += r.label == MoveLabel::Tricky;
                    m = r.best;
                    const unsigned t = move_motifs(pos, m);
                    if ((t & goal) && !hit) { hit = true; so.goal = 0; engine.set_style(so); } // reached: now just win
                    brill += r.label == MoveLabel::Brilliant;
                    tricks += r.label == MoveLabel::Tricky;
                    if (dump && on) dump << pos.fen() << "|" << m.to_uci() << "|" << (r.label == MoveLabel::Brilliant ? 'B' : r.label == MoveLabel::Tricky ? 'T' : '-') << "\n";
                } else {
                    m = human.predict_human(pos, rng() % 5 == 0 ? 1 : 2);
                }
                pos.do_move(m);
            }
            reached += hit;
            games_b += gb > 0;
            games_t += gt >= 3;
            if (res == (us == WHITE ? GameResult::WHITE_WINS : GameResult::BLACK_WINS)) ++wins;
            else if (res == GameResult::WHITE_WINS || res == GameResult::BLACK_WINS) ++losses;
        }
        std::printf("%-8s goal reached in %d of %d games, wins %d, losses %d, brilliant %d (in %d games), tricky %d (3+ in %d)\n", on ? "with:" : "without:", reached, games, wins, losses, brill, games_b, tricks, games_t);
        std::fflush(stdout);
    }
    return 0;
}

int cmd_suite(const Args& a, std::shared_ptr<const nnue::Network> net) {
    std::vector<SuitePosition> suite;
    if (a.has("file")) {
        std::string err;
        int skipped = 0;
        if (!load_epd_file(a.get("file"), suite, &err, &skipped)) {
            std::cerr << err << "\n";
            return 1;
        }
        if (skipped) std::printf("skipped %d invalid EPD lines\n", skipped);
    } else {
        suite = builtin_wac_suite();
    }
    Search search(int(a.num("hash", 64)));
    search.set_network(net);
    const int ms = int(a.num("movetime", 1000));
    const SuiteResult r = run_suite(search, suite, ms, g_stop, [](const SuiteEntryResult& e, int i, int n) {
        std::printf("[%3d/%3d] %-10s expected %-12s found %-8s %s  (d%d %s)\n", i + 1, n, e.id.c_str(),
                    e.expected.c_str(), e.found.c_str(), e.solved ? "OK  " : "MISS", e.depth,
                    score_to_string(e.score).c_str());
        std::fflush(stdout);
    });
    std::printf("\nsolved %d / %d  ->  estimated Elo ~%.0f (heuristic, %d ms/pos)\n", r.solved, r.total, r.elo_estimate, ms);
    return 0;
}

// --------------------------------------------------------------------------- UCI
class UciEngine {
public:
    explicit UciEngine(std::shared_ptr<const nnue::Network> net) : search_(64) { search_.set_network(std::move(net)); }
    ~UciEngine() { stop(); }

    void loop() {
        std::string line;
        while (std::getline(std::cin, line)) {
            if (!handle(line)) break;
        }
        stop();
    }

private:
    void stop() {
        search_.stop();
        if (thread_.joinable()) thread_.join();
    }

    bool handle(const std::string& line) {
        std::istringstream ss(line);
        std::string cmd;
        ss >> cmd;
        if (cmd == "uci") {
            std::printf("id name %s\nid author Barracuda Team\n", kVersion);
            std::printf("option name Hash type spin default 64 min 1 max 65536\n");
            std::printf("option name EvalFile type string default barracuda.bnn\n");
            std::printf("option name EvalMode type combo default Auto var Auto var Classical var NNUE\n");
            std::printf("option name Style type check default false\n");
            std::printf("uciok\n");
        } else if (cmd == "isready") {
            std::printf("readyok\n");
        } else if (cmd == "ucinewgame") {
            stop();
            search_.new_game();
        } else if (cmd == "setoption") {
            stop();
            setoption(ss);
        } else if (cmd == "position") {
            stop();
            position(ss);
        } else if (cmd == "go") {
            stop();
            go(ss);
        } else if (cmd == "stop") {
            stop();
        } else if (cmd == "quit") {
            return false;
        } else if (cmd == "d") {
            std::printf("%s", pos_.pretty().c_str());
        } else if (cmd == "eval") {
            std::printf("static eval (stm): %s  [%s]\n", score_to_string(search_.static_eval(pos_)).c_str(),
                        search_.nnue_active() ? "NNUE" : "classical");
        } else if (cmd == "perft") {
            int d = 5;
            ss >> d;
            cmd_perft(d, pos_.fen());
        } else if (cmd == "bench") {
            int d = 10;
            ss >> d;
            cmd_bench(d, search_.network());
        } else if (!cmd.empty()) {
            std::printf("info string unknown command: %s\n", cmd.c_str());
        }
        std::fflush(stdout);
        return true;
    }

    void setoption(std::istringstream& ss) {
        std::string tok, name, value;
        bool in_value = false;
        while (ss >> tok) {
            if (tok == "name") continue;
            if (tok == "value") { in_value = true; continue; }
            (in_value ? value : name) += (in_value ? (value.empty() ? "" : " ") : (name.empty() ? "" : " ")) + tok;
        }
        if (name == "Hash") {
            search_.set_hash_mb(std::size_t(std::max(1, std::atoi(value.c_str()))));
        } else if (name == "EvalFile") {
            if (auto net = try_load_net(value, true)) search_.set_network(net);
        } else if (name == "Style") {
            StyleOptions so;
            so.enabled = value == "true";
            search_.set_style(so);
        } else if (name == "EvalMode") {
            search_.set_eval_mode(value == "Classical" ? EvalMode::CLASSICAL : value == "NNUE" ? EvalMode::NNUE : EvalMode::AUTO);
        }
    }

    void position(std::istringstream& ss) {
        std::string tok;
        ss >> tok;
        if (tok == "startpos") {
            pos_.set_fen(Position::START_FEN);
            ss >> tok; // "moves" (optional)
        } else if (tok == "fen") {
            std::string fen;
            while (ss >> tok && tok != "moves") fen += tok + " ";
            if (!pos_.set_fen(fen)) std::printf("info string invalid fen\n");
        }
        while (ss >> tok) {
            const Move m = parse_uci_move(pos_, tok);
            if (!m) {
                std::printf("info string illegal move %s\n", tok.c_str());
                break;
            }
            pos_.do_move(m);
        }
    }

    void go(std::istringstream& ss) {
        SearchLimits lim;
        std::string tok;
        while (ss >> tok) {
            long long v = 0;
            if (tok == "infinite") { lim.infinite = true; continue; }
            if (!(ss >> v)) break;
            if (tok == "depth") lim.depth = int(v);
            else if (tok == "movetime") lim.movetime_ms = v;
            else if (tok == "wtime") lim.time_ms[WHITE] = v;
            else if (tok == "btime") lim.time_ms[BLACK] = v;
            else if (tok == "winc") lim.inc_ms[WHITE] = v;
            else if (tok == "binc") lim.inc_ms[BLACK] = v;
            else if (tok == "movestogo") lim.movestogo = int(v);
            else if (tok == "nodes") lim.nodes = std::uint64_t(v);
        }
        const Position root = pos_;
        thread_ = std::thread([this, root, lim] {
            const SearchResult r = search_.go(root, lim, print_info);
            std::printf("bestmove %s", r.best.to_uci().c_str());
            if (r.ponder) std::printf(" ponder %s", r.ponder.to_uci().c_str());
            std::printf("\n");
            std::fflush(stdout);
        });
    }

    Search search_;
    Position pos_;
    std::thread thread_;
};

void usage() {
    std::printf(
        "%s - command line\n\n"
        "  barracuda-cli                       UCI mode (for Cute Chess, Arena, BanksiaGUI, ...)\n"
        "  barracuda-cli perft <depth> [fen]   move generator verification\n"
        "  barracuda-cli bench [depth]         fixed-depth node/speed benchmark\n"
        "  barracuda-cli selfplay --games N --depth D [--nodes N] [--threads T] [--style] [--out selfplay.txt]\n"
        "  barracuda-cli style-test [--games 20] [--movetime 200]   strange style vs normal play (how often, how costly)\n"
        "  barracuda-cli trap-test [--games 10] [--movetime 100]    traps on/off against a human-like opponent (moves to win)\n"
        "  barracuda-cli goal-test [--goal 2] [--brilliant 0] [--games 10] [--human human.mdl]   how often a goal is reached\n"
        "                           goals: 1 fork, 2 queen fork, 4 discovered check, 8 discovered check on the queen, 16 double check, 64 queen sacrifice\n"
        "  barracuda-cli train --data selfplay.txt [--out barracuda.bnn] [--net init.bnn] [--epochs N]\n"
        "                      [--batch N] [--lr X] [--lambda X] [--threads N] [--max-samples N]\n"
        "  barracuda-cli suite [--file wac.epd] [--movetime ms]   tactical suite + Elo estimate\n"
        "  barracuda-cli import-games --in games.csv|jsonl [--out human.txt] [--depth 6]   website games -> training data\n"
        "  barracuda-cli import-pgn --in games.pgn|- [--games 50000] [--min-elo 1200 --max-elo 1800] [--every 3] [--depth 5] [--out human.txt]\n"
        "                           PGN (e.g. Lichess, via zstdcat file.pgn.zst | ... --in -) -> training data\n"
        "  barracuda-cli import-pgn ... --moves-out human_moves.txt [--moves-only 1] [--moves-every 2]   also write the moves people played\n"
        "  barracuda-cli train-human --data human_moves.txt [--out human.mdl] [--epochs 6]   learn how people choose moves\n"
        "  barracuda-cli publish [--net barracuda.bnn] [--out web/net] [--games 40] [--push]   website network + manifest (+ git push)\n"
        "  barracuda-cli match [--games N] [--movetime ms] [--net f.bnn]   NNUE vs classical, Elo +/- margin\n\n"
        "  Global: --net <file.bnn> (default: ./barracuda.bnn if present)  --classical\n",
        kVersion);
}

} // namespace

int main(int argc, char** argv) {
    Position::init();
    std::ios::sync_with_stdio(false);
    const std::string sub = argc > 1 ? argv[1] : "";
    const bool has_sub = !sub.empty() && sub.rfind("--", 0) != 0;
    const Args args = parse_args(argc, argv, has_sub ? 2 : 1);

    std::shared_ptr<const nnue::Network> net =
        args.has("net") ? try_load_net(args.get("net"), true) : autoload_net(argv[0]);
    if (args.has("classical")) net = nullptr;

    if (!has_sub) {
        std::printf("%s by the Barracuda team (NNUE %s, SIMD %s)\n", kVersion, net ? "loaded" : "not loaded",
                    nnue::simd_backend());
        std::fflush(stdout);
        UciEngine uci(net);
        uci.loop();
        return 0;
    }
    if (sub == "perft") {
        const int d = args.positional.empty() ? 5 : std::stoi(args.positional[0]);
        std::string fen;
        for (std::size_t i = 1; i < args.positional.size(); ++i) fen += args.positional[i] + " ";
        return cmd_perft(d, fen);
    }
    if (sub == "bench") return cmd_bench(args.positional.empty() ? 10 : std::stoi(args.positional[0]), net);
    if (sub == "selfplay") return cmd_selfplay(args, net);
    if (sub == "train") return cmd_train(args);
    if (sub == "suite") return cmd_suite(args, net);
    if (sub == "match") return cmd_match(args, net);
    if (sub == "style-test") return cmd_style_test(args, net);
    if (sub == "goal-test") return cmd_goal_test(args, net);
    if (sub == "trap-test") return cmd_trap_test(args, net);
    if (sub == "publish") return cmd_publish(args);
    if (sub == "import-games") return cmd_import_games(args, net);
    if (sub == "import-pgn") return cmd_import_pgn(args, net);
    if (sub == "train-human") return cmd_train_human(args);
    usage();
    return sub == "help" || sub == "-h" ? 0 : 1;
}
