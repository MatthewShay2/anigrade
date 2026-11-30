-- Starter catalog (ids are local; swap in AniList ids later if you import from there)
insert into anime (id,title,year,episodes,genres,synopsis) values
(1,'Cowboy Bebop',1998,26,'{Sci-Fi,Action}','Bounty hunters drift through space, chasing paydays and running from their pasts.'),
(2,'Fullmetal Alchemist: Brotherhood',2009,64,'{Action,Fantasy}','Two brothers search for a way to undo a forbidden alchemy experiment.'),
(3,'Spirited Away',2001,1,'{Fantasy,Film}','A girl wanders into a spirit world and must work in a bathhouse to free her parents.'),
(4,'Frieren: Beyond Journey’s End',2023,28,'{Fantasy,Drama}','After the hero party defeats the demon king, an elf mage learns what time meant to her friends.'),
(5,'Death Note',2006,37,'{Thriller,Mystery}','A student finds a notebook that kills anyone whose name is written in it.'),
(6,'Steins;Gate',2011,24,'{Sci-Fi,Thriller}','A self-styled mad scientist discovers a way to send messages to the past.'),
(7,'Haikyu!!',2014,25,'{Sports,Comedy}','A short, fierce first-year joins a volleyball team and chases the court’s best players.'),
(8,'Mob Psycho 100',2016,37,'{Action,Comedy}','A shy middle schooler with huge psychic power just wants to grow as a person.'),
(9,'Violet Evergarden',2018,13,'{Drama,Fantasy}','A former soldier writes letters for others and learns what feelings are.'),
(10,'One Punch Man',2015,12,'{Action,Comedy}','A hero who beats every enemy in one hit struggles with having nothing left to prove.')
on conflict (id) do nothing;
