# StackOff C++ backend: one static binary with no runtime dependencies.
# Third-party sources are downloaded once into vendor/ (git-ignored), checked against a pinned
# SHA-256, and kept in one directory per version so that bumping a version rebuilds.
HTTPLIB := vendor/cpp-httplib-0.70.0
JSON := vendor/nlohmann-json-3.12.0
SQLITE := vendor/sqlite-3550000
FETCH := ../../tools/fetch.sh
OUT := ../../dist/cpp/stackoff-cpp

CXXFLAGS := -std=c++20 -O2 -Wall -Wextra -isystem $(HTTPLIB) -isystem $(JSON) -isystem $(SQLITE)
# Static glibc warns that getaddrinfo needs its shared resolver plugins at run time: harmless
# here because HOST is always a numeric address, which glibc parses without them.
LDFLAGS := -static -pthread -s
# Recommended by sqlite.org for embedded use. THREADSAFE=2 skips SQLite's own connection mutex:
# main.cpp already serializes every use of its single connection.
SQLITE_FLAGS := -O2 -DSQLITE_DQS=0 -DSQLITE_THREADSAFE=2 -DSQLITE_DEFAULT_MEMSTATUS=0 \
                -DSQLITE_OMIT_LOAD_EXTENSION -DSQLITE_OMIT_DEPRECATED -DSQLITE_OMIT_SHARED_CACHE

$(OUT): main.cpp $(HTTPLIB)/httplib.h $(JSON)/json.hpp $(SQLITE)/sqlite3.o
	mkdir -p $(dir $@)
	$(CXX) $(CXXFLAGS) main.cpp $(SQLITE)/sqlite3.o $(LDFLAGS) -o $@

# The amalgamation is one 9 MB C file: compiled once into its own object.
$(SQLITE)/sqlite3.o: $(SQLITE)/sqlite3.c
	$(CC) $(SQLITE_FLAGS) -c $< -o $@

$(HTTPLIB)/httplib.h:
	$(FETCH) https://raw.githubusercontent.com/yhirose/cpp-httplib/v0.70.0/httplib.h \
	  afeedaf2711c84793bfd09c9a20abf1b67747163f9b0be72f860e93de8ddba55 $@

$(JSON)/json.hpp:
	$(FETCH) https://github.com/nlohmann/json/releases/download/v3.12.0/json.hpp \
	  aaf127c04cb31c406e5b04a63f1ae89369fccde6d8fa7cdda1ed4f32dfc5de63 $@

$(SQLITE)/sqlite3.c:
	$(FETCH) https://sqlite.org/2026/sqlite-autoconf-3550000.tar.gz \
	  1d9c4569215c99f8e8e1c4a8aa405a89105de45bb1ce010a6bfba9dfa74049e8 $(SQLITE)/sqlite.tar.gz
	tar -xzf $(SQLITE)/sqlite.tar.gz -C $(SQLITE) --strip-components=1 \
	  sqlite-autoconf-3550000/sqlite3.c sqlite-autoconf-3550000/sqlite3.h
	rm $(SQLITE)/sqlite.tar.gz
